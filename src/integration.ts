import { randomUUID } from 'node:crypto'
import {
  add,
  current,
  record,
  task,
  type State,
  type Task,
  type Run,
} from './model.ts'
import { allowed, combine, git } from './git.ts'

// Older projects chained every handoff to the preceding integration.
// Keep real writer/consumer edges, including explicit prerequisites.
export function independentMerges(s: State) {
  if (!s.projects.at(-1)?.management) return
  const list = current(s)
  let prior: Task | undefined
  for (const t of list) {
    if (t.kind !== 'integrate') continue
    if (t.stage !== 'Done' && t.deps.length === 2 && t.deps[1] === prior?.id)
      t.deps.pop()
    prior = t
  }
}
export function queueIntegration(s: State, writer: Task) {
  const list = current(s)
  const previous =
    !s.projects.at(-1)?.management &&
    list.findLast((x) => x.kind === 'integrate')
  const job = add(s, {
    kind: 'integrate',
    owner: 'lead',
    priority: 'P0',
    title: 'Integrate ' + writer.id + ' · ' + writer.title,
    deps: [writer.id, ...(previous ? [previous.id] : [])],
    parent: writer.parent,
    check: s.projects.at(-1)!.check,
    reason: 'Waiting to merge ' + writer.id,
  })
  for (const x of list) {
    if (x.stage !== 'Done' && x.deps.includes(writer.id) && x.kind !== 'review')
      x.deps.push(job.id)
  }
  return job
}

const ref = 'refs/heads/team-integration'
// Before this scheduler, the active repair batch lived in independent chains
// of commits. Seed from their tips once, retaining the exact reviewed base.
export function upgradeIntegration(s: State) {
  const p = s.projects.at(-1)
  if (!p || p.closed || p.integration || !p.repo) return
  const list = current(s)
  // Legacy operator and finding rows derived deps entirely from file overlap.
  for (const x of list)
    if (x.origin && x.stage === 'Ready')
      x.deps = x.deps.filter((id) => task(s, id).kind !== 'engineer')
  if (list.some((x) => x.kind === 'integrate')) return
  const check = list.find((t) => t.kind === 'check')
  const base = check?.hash || p.rev
  const writers = list.filter(
    (t) =>
      t.kind === 'engineer' &&
      t.stage === 'Done' &&
      t.hash &&
      (!check?.hash || check.batch?.includes(t.id)),
  )
  if (!writers.length && !check?.hash) return
  let head = base
  if (writers.length) {
    const tips = git(
      p.repo,
      'merge-base',
      '--independent',
      base,
      ...writers.map((t) => t.hash!),
    )
      .split('\n')
      .filter((h) => h !== base)
    if (tips.length) {
      try {
        head = combine(p.repo, 'upgrade-' + randomUUID(), base, tips).base
      } catch {
        // Legacy conflicts must go through the same supervised merge process.
        for (const hash of tips)
          queueIntegration(
            s,
            writers.find((x) => x.hash === hash)!,
          )
        if (check) check.stage = 'Waiting'
      }
    }
  }
  git(p.repo, 'update-ref', ref, head, '')
  p.integration = head
  record(
    s,
    'Integration branch initialized · ' +
      head.slice(0, 8) +
      ' · ' +
      writers.length +
      ' prior handoffs',
  )
}

// A Chromium startup timeout happens after the exact candidate was captured
// but before publication. Resume that candidate, including resolved conflicts.
export function launchTimeout(r?: Run) {
  return !!(
    r?.end &&
    r.hash &&
    r.base &&
    r.error?.startsWith('browserType.launch: Timeout ')
  )
}

export function beginMerge(s: State, t: Task, gen: number) {
  const p = s.projects.at(-1)!
  const source = task(s, t.deps[0])
  if (!source.hash) throw Error('Missing handoff revision')
  const base = p.integration || p.rev
  const prior = t.runs.at(-2)
  if (launchTimeout(prior) && prior?.base === base && prior?.hash) {
    git(p.repo, 'merge-base', '--is-ancestor', base, prior.hash)
    git(p.repo, 'merge-base', '--is-ancestor', source.hash, prior.hash)
    const { dir } = combine(p.repo, t.id + '-' + gen, prior.hash, [])
    record(s, 'Retrying verification on ' + prior.hash.slice(0, 9), t)
    return { dir, base, conflicts: [] as string[] }
  }
  const info = combine(p.repo, t.id + '-' + gen, base, [])
  const dir = info.dir
  try {
    git(dir, 'merge', '--ff', '--no-edit', source.hash)
    return { ...info, conflicts: [] as string[] }
  } catch (error) {
    return {
      ...info,
      conflicts: mergeConflicts(dir, source.hash, source.files, error),
    }
  }
}
export function mergeConflicts(
  dir: string,
  hash: string,
  files: string[],
  error: unknown,
) {
  const conflicts = git(dir, 'diff', '--name-only', '--diff-filter=U', '-z')
    .split('\0')
    .filter(Boolean)
  if (!conflicts.length || git(dir, 'rev-parse', 'MERGE_HEAD') !== hash)
    throw error
  if (
    conflicts.some((f) => !allowed(f) || !files.includes(f)) ||
    git(dir, 'ls-files', '-u')
      .split('\n')
      .some((line) => /^(120000|160000)/.test(line))
  )
    throw Error(
      'Conflict outside regular assigned files · ' + conflicts.join(', '),
    )
  return conflicts
}

// Keep the original merge index intact until the agent has finished. Only
// unmerged paths may be changed. Cleanly merged edits belong to Git.
export function resolveMerge(
  dir: string,
  base: string,
  incoming: string,
  files: string[],
) {
  if (
    git(dir, 'rev-parse', 'HEAD') !== base ||
    git(dir, 'rev-parse', 'MERGE_HEAD') !== incoming
  )
    throw Error('Merge inputs changed')
  const edited = git(dir, 'diff', '--name-only', '-z')
    .split('\0')
    .filter(Boolean)
  if (
    edited.some((f) => !files.includes(f)) ||
    git(dir, 'ls-files', '--others', '--exclude-standard')
  )
    throw Error('Edit outside conflict scope')
  git(dir, '--literal-pathspecs', 'add', '-A', '--', ...files)
  if (
    git(dir, 'ls-files', '-u') ||
    git(dir, '--literal-pathspecs', 'ls-files', '--stage', '--', ...files)
      .split('\n')
      .some((line) => /^(120000|160000)/.test(line))
  )
    throw Error('Invalid conflict resolution')
  for (const f of files) {
    if (!git(dir, '--literal-pathspecs', 'ls-files', '--', f)) continue
    if (/^(<{7,}|={7,}|>{7,}|\|{7,})(?: |$)/m.test(git(dir, 'show', ':' + f)))
      throw Error('Unresolved conflict markers · ' + f)
  }
  git(
    dir,
    'commit',
    '-qm',
    'Integrate ' + incoming.slice(0, 8) + ' · resolve ' + files.join(', '),
  )
}
export function publish(
  s: State,
  t: Task,
  dir: string,
  base: string,
  hash: string,
) {
  const p = s.projects.at(-1)!
  const incoming = task(s, t.deps[0]).hash!
  if (
    (p.integration || p.rev) !== base ||
    git(dir, 'rev-parse', 'HEAD') !== hash ||
    git(dir, 'status', '--porcelain')
  )
    throw Error('Integration changed during verification')
  git(dir, 'merge-base', '--is-ancestor', base, hash)
  git(dir, 'merge-base', '--is-ancestor', incoming, hash)
  git(p.repo, 'update-ref', ref, hash, p.integration || '')
  t.hash = p.integration = hash
}
