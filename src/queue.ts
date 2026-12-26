import { add, current, record, type State, type Task } from './model.ts'
import { allowed } from './git.ts'
import type { Result } from './runtime.ts'

type Job = Result['jobs'][number]
export function byLoad(s: State, preferred: string, exclude?: string) {
  const list = current(s)
  const load = (id: string) =>
    list.filter(
      (x) =>
        x.owner === id &&
        x.stage !== 'Done' &&
        (x.kind === 'engineer' ||
          x.kind === 'audit' ||
          x.kind === 'helper' ||
          x.kind === 'review'),
    ).length
  // Break ties by the least recent assignment. A succession of single
  // findings should not all go to the first person who touched the file.
  const recent = (id: string) =>
    s.projects.at(-1)?.management
      ? list.findLastIndex((x) => x.kind === 'engineer' && x.owner === id)
      : -1
  const ids = Object.keys(s.members).filter(
    (id) => id !== 'lead' && id !== exclude,
  )
  return ids.sort(
    (a, b) =>
      load(a) - load(b) ||
      recent(a) - recent(b) ||
      Number(b === preferred) - Number(a === preferred),
  )[0]
}
export function overlaps(a: string[], b: string[]) {
  return a.some((path) =>
    b.some((other) => other.toLowerCase() === path.toLowerCase()),
  )
}
export class AssignmentError extends Error {}
export const invalidIssue = 'Issue needs a title, check and approved file scope'
export function writers(s: State) {
  return current(s).filter(
    (t) =>
      t.kind === 'engineer' &&
      t.files.length &&
      (!t.repairBase || (t.origin === 'operator' && t.stage === 'Done')),
  )
}
// During verification every new issue belongs to the same integration round.
// The reviewer can only advance after all the descendants have handed off.
export function enqueueIssue(
  s: State,
  source: Task,
  job: Job,
  manual: boolean | 'lead' = false,
) {
  const list = current(s)
  const check = list.find((x) => x.kind === 'check')
  const title = job.title.trim()
  const scope = writers(s)
  const files = [...new Set(job.files)]
  if (
    !title ||
    !job.check.trim() ||
    (!manual && !files.length) ||
    files.some(
      (f) =>
        !allowed(f) ||
        (manual !== true && !scope.some((t) => t.files.includes(f))),
    )
  )
    throw new AssignmentError(invalidIssue)
  const prior = list.find(
    (t) =>
      t.kind === 'engineer' &&
      (t.stage !== 'Done' ||
        list.some(
          (x) =>
            x.kind === 'integrate' && x.stage !== 'Done' && x.deps[0] === t.id,
        )) &&
      t.title
        .replace(/^Repair \d+ · /, '')
        .trim()
        .toLowerCase() === title.toLowerCase() &&
      files.every((f) => t.files.includes(f)),
  )
  if (prior) {
    record(s, 'Already queued · ' + prior.id, source)
    return prior
  }
  const owners = scope.filter((x) => overlaps(files, x.files))
  const preferred =
    owners.find((x) => x.owner === job.owner)?.owner ||
    owners[0]?.owner ||
    job.owner
  const owner =
    manual && job.owner !== 'auto'
      ? job.owner
      : byLoad(s, preferred, check?.owner)
  if (
    !owner ||
    owner === check?.owner ||
    owner === 'lead' ||
    !Object.hasOwn(s.members, owner)
  )
    throw Error('Choose an engineer other than the reviewer')
  const issue = add(s, {
    kind: 'engineer',
    title,
    owner,
    files,
    check: job.check,
    effort: job.effort === 'auto' ? undefined : job.effort,
    priority: job.priority ?? 'P2',
    deps: [],
    origin: manual === true ? 'operator' : 'finding',
    reportedBy: manual === true ? undefined : source.id,
    milestone: s.projects
      .at(-1)
      ?.milestones?.find((m) => m.id === job.milestone)?.id,
    reason:
      manual === true
        ? 'Added by you'
        : 'Found by ' + s.members[source.owner] + ' · ' + source.id,
    input: manual ? [] : [source.id + ' · ' + source.summary.slice(0, 600)],
    ...(check
      ? { parent: check.id, stage: 'Waiting' as const, pending: true }
      : {}),
  })
  if (check && ['Waiting', 'Review'].includes(check.stage) && check.hash)
    release(s, check)
  return issue
}
export function release(s: State, check: Task) {
  const pending = current(s).filter(
    (t) => t.parent === check.id && t.pending && t.stage === 'Waiting',
  )
  if (!check.hash || !pending.length) return
  for (const item of pending) {
    item.pending = false
    item.repairBase = check.hash
    item.stage = 'Ready'
    ;(check.batch ??= []).push(item.id)
  }
  check.stage = 'Waiting'
  check.reason = 'Waiting for queued changes'
}
export function discoveries(s: State, t: Task, jobs: Job[]) {
  for (const job of jobs) {
    try {
      enqueueIssue(s, t, job)
    } catch {
      record(s, 'Scope review needed · ' + job.title.slice(0, 100), t)
      t.input.push('Unqueued finding · ' + job.title + ' · ' + job.check)
    }
  }
}
// A change to one product area must not re-open every other area's audit.
function areas(s: State) {
  const seen = new Set<string>()
  const list = current(s)
  const byId = new Map(list.map((t) => [t.id, t]))
  const merges = list.filter(
    (t) => t.kind === 'integrate' && t.stage === 'Done',
  )
  return writers(s).flatMap((area) => {
    if (area.origin || area.parent || area.stage !== 'Done') return []
    const files = area.files.filter((f) => !seen.has(f))
    if (!files.length) return []
    files.forEach((f) => seen.add(f))
    const last = merges.findLast((m) =>
      overlaps(files, byId.get(m.deps[0])?.files ?? []),
    )
    return [
      {
        id: area.id,
        title: area.title,
        files,
        owner: area.owner,
        revision: last?.id ?? area.hash ?? area.id,
      },
    ]
  })
}

export function opportunities(s: State) {
  const p = s.projects.at(-1)
  const list = current(s)
  const check = list.find((t) => t.kind === 'check')
  const active = list.filter((t) => t.stage !== 'Done')
  const idle = Object.keys(s.members).filter(
    (id) =>
      id !== 'lead' &&
      id !== check?.owner &&
      !active.some(
        (t) =>
          t.owner === id &&
          (t.stage === 'Running' ||
            (t.stage === 'Ready' &&
              !t.hold &&
              t.deps.every((d) =>
                list.some((x) => x.id === d && x.stage === 'Done'),
              ))),
      ),
  )
  const plan = areas(s)
  const eligible =
    !!p?.management &&
    !p.closed &&
    !s.paused &&
    !!p.integration &&
    check &&
    ['Waiting', 'Running'].includes(check.stage) &&
    idle.length &&
    plan.length > 1
  const available = eligible
    ? plan.filter(
        (area) =>
          p.management?.coverage?.[area.id] !== area.revision &&
          !active.some(
            (t) =>
              t.area === area.id ||
              (t.kind !== 'integrate' && overlaps(t.files, area.files)) ||
              (p.management?.coverage?.[area.id] &&
                t.kind === 'integrate' &&
                overlaps(
                  list.find((x) => x.id === t.deps[0])?.files ?? [],
                  area.files,
                )),
          ),
      )
    : []
  return { idle, available }
}

function addAudit(
  s: State,
  check: Task,
  area: ReturnType<typeof areas>[number],
  owner: string,
  revision: string,
  focus: string,
) {
  const lead = s.projects.at(-1)?.management
  if (lead) (lead.coverage ??= {})[area.id] = area.revision
  return add(s, {
    owner,
    kind: 'audit',
    area: area.id,
    parent: check.id,
    title: 'Audit · ' + area.title,
    priority: 'P1',
    check: s.tasks.find((t) => t.id === area.id)!.check,
    reason: 'Coverage review · ' + area.id,
    auditBase: revision,
    input: [
      'Inspect ' +
        area.files.join(', ') +
        '. Report separate issues for missing or incomplete behaviors in this area. Exclude work already implemented or waiting to merge. Compare with the existing assignment list first.',
      focus,
    ].filter(Boolean),
  })
}

export function discover(s: State, id: string, owner: string, focus: string) {
  const { idle, available } = opportunities(s)
  const area = available.find((x) => x.id === id)
  if (!area || !idle.includes(owner))
    throw Error('Coverage or availability changed')
  const check = current(s).find((t) => t.kind === 'check')!
  return addAudit(s, check, area, owner, s.projects.at(-1)!.integration!, focus)
}

export function audit(s: State, check: Task) {
  const p = s.projects.at(-1)!
  if (p.closed || !['Ready', 'Review'].includes(check.stage)) return false
  if (check.stage === 'Ready') {
    if (check.batch?.length) return false
    const last = current(s).findLast(
      (t) => t.parent === check.id && t.repairBase && t.stage === 'Done',
    )
    if (last?.hash) check.hash = last.hash
  }
  if (!check.hash) return false
  const plan = areas(s)
  if (!plan.length) return false
  check.batch = []
  for (const area of plan) addAudit(s, check, area, area.owner, check.hash, '')
  check.stage = 'Waiting'
  check.reason = 'Checking coverage across ' + plan.length + ' assignments'
  record(s, check.reason, check)
  return true
}
