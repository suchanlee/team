import {
  add,
  children,
  current,
  record,
  task,
  type Run,
  type State,
  type Task,
} from './model.ts'
import { invalidIssue, release } from './queue.ts'
import { git, allowed, capture } from './git.ts'

// Only a completed, staged handoff with recognized editor backups is salvageable.
// Keep the original worktree as evidence. Never add unassigned files to a commit.
export function draft(s: State, t: Task, r: Run) {
  const repo = s.projects.at(-1)!.repo
  if (
    !r.base ||
    r.dir !== repo + '-' + t.id + '-' + r.gen ||
    git(r.dir, 'rev-parse', 'HEAD') !== r.base
  )
    throw Error('Draft base changed')
  if (
    git(r.dir, 'diff', '--name-only') ||
    git(r.dir, 'ls-files', '--others', '--exclude-standard')
  )
    throw Error('Draft changed after handoff')
  const paths = git(
    r.dir,
    'diff',
    '--cached',
    '--no-renames',
    '--name-only',
    '-z',
    r.base,
  )
    .split('\0')
    .filter(Boolean)
  const files = paths.filter((f) => t.files.includes(f) && allowed(f))
  const extra = paths.filter((f) => !files.includes(f))
  const added = new Set(
    git(
      r.dir,
      'diff',
      '--cached',
      '--no-renames',
      '--diff-filter=A',
      '--name-only',
      '-z',
      r.base,
    ).split('\0'),
  )
  if (
    !files.length ||
    extra.some(
      (x) =>
        !added.has(x) ||
        !files.some(
          (f) =>
            ['-e', '.bak', '.orig', '~'].includes(x.slice(f.length)) &&
            x.startsWith(f),
        ),
    )
  )
    throw Error('Unrecognized edits require manual review')
  if (
    git(
      r.dir,
      'diff',
      '--cached',
      '--no-renames',
      '--diff-filter=DTU',
      '--name-only',
      r.base,
    )
  )
    throw Error('Deleted files or type changes require manual review')
  return { files, extra, tree: git(r.dir, 'write-tree') }
}
export function restoreDraft(s: State, owner: Task, dir: string, base: string) {
  const previous = owner.runs.at(-1)!
  const { files, tree } = draft(s, owner, previous)
  if (base !== previous.base) throw Error('Recovery base changed')
  git(
    dir,
    '--literal-pathspecs',
    'restore',
    '--source=' + tree,
    '--staged',
    '--worktree',
    '--',
    ...files,
  )
  return capture(dir, base, files, owner.id + ' recovered draft')
}

// The restored draft may predate a dependency that landed while its owner
// was working. Refresh only the isolated recovery checkout, never the branch.
export function refreshHandoff(dir: string, integration: string) {
  try {
    git(dir, 'merge', '--ff', '--no-edit', integration)
    return git(dir, 'rev-parse', 'HEAD')
  } catch (error) {
    if (!git(dir, 'ls-files', '-u')) throw error
    // Keep both versions intact for the normal scoped conflict resolver.
    git(dir, 'merge', '--abort')
    return undefined
  }
}

export function supervise(s: State) {
  const list = current(s)
  if (s.paused || s.projects.at(-1)?.closed) return false
  let dirty = false
  const check = list.find((t) => t.kind === 'check')
  // Reconcile a missed handoff on startup or a later scan, even if no
  // other task is going to complete and wake up the queue.
  if (
    check?.hash &&
    ['Waiting', 'Review'].includes(check.stage) &&
    list.some(
      (x) => x.parent === check.id && x.pending && x.stage === 'Waiting',
    )
  ) {
    release(s, check)
    record(s, 'Released queued work waiting on ' + check.id, check)
    dirty = true
  }
  for (const t of list) {
    if (t.stage !== 'Stopped' || t.hold) continue
    // A rejected repair batch rolls back check.hash. An approved follow-up
    // can still run on the completed review's revision, then force a new review.
    const review = t.runs.at(-1)
    if (
      t.kind === 'check' &&
      t.reason === invalidIssue &&
      review?.error === invalidIssue &&
      review.end &&
      review.turn &&
      review.gen === t.gen &&
      review.hash &&
      review.results &&
      review.hash === s.projects.at(-1)?.integration &&
      children(s, t).some(
        (c) => c.pending && c.origin === 'operator' && c.stage === 'Waiting',
      ) &&
      children(s, t).every(
        (c) => c.stage === 'Done' || (c.pending && c.stage === 'Waiting'),
      )
    ) {
      t.hash = review.hash
      t.batch = []
      release(s, t)
      record(
        s,
        'Released approved work after rejected review · ' + t.batch.join(', '),
        t,
      )
      dirty = true
      continue
    }
    if (
      t.kind === 'check' &&
      t.reason.startsWith('Repair limit reached') &&
      t.runs.at(-1)?.outcome === 'repair' &&
      t.runs.at(-1)?.end &&
      children(s, t).every((c) => c.stage === 'Done')
    ) {
      t.stage = 'Ready'
      t.reason = 'Continuing review of the latest revision'
      record(s, t.reason, t)
      dirty = true
      continue
    }
    if (
      (t.decision && !t.decision.answer) ||
      ![
        'engineer',
        'helper',
        'check',
        'review',
        'audit',
        'integrate',
        'diagnose',
      ].includes(t.kind) ||
      children(s, t).some((c) => c.kind === 'unblock' && c.stage !== 'Done')
    )
      continue
    const r = t.runs.at(-1)
    if (!r?.end || !r.turn || r.gen !== t.gen || t.reason === 'Cancelled')
      continue
    // Ordinary blockers go directly to the persistent lead. The recovery
    // machinery still prepares drafts and failed reviews for inspection.
    if (
      s.projects.at(-1)?.management &&
      ['engineer', 'helper', 'review', 'audit'].includes(t.kind) &&
      !r.error?.startsWith('Edit outside assigned files') &&
      !r.error?.startsWith('Partial edits')
    )
      continue
    const failedReview =
      t.kind === 'check' &&
      !!r.hash &&
      !!r.results &&
      (!s.projects.at(-1)?.integration ||
        r.hash === s.projects.at(-1)?.integration) &&
      (r.outcome === 'blocked' ||
        (r.outcome === 'done' && r.checksPassed === false) ||
        !!r.blocker ||
        r.error === invalidIssue ||
        r.error === 'Missing repair jobs' ||
        r.error === 'Incomplete verification evidence')
    if (t.kind === 'check' && !failedReview) continue
    // Earlier service versions marked scans as interventions even when
    // nothing ran. Recover a rejected review that has never been diagnosed.
    const earlier = children(s, t).findLast((c) => c.kind === 'unblock')
    if (
      r.supervised &&
      (!failedReview || (earlier && earlier.created >= r.start))
    )
      continue
    const backup = r.error?.startsWith('Edit outside assigned files')
    const partial =
      !!r.blocker && r.error?.startsWith('Partial edits before handoff')
    if (
      !failedReview &&
      !backup &&
      !partial &&
      r.outcome !== 'blocked' &&
      r.error !== 'Repair made no changes · inspect the reported blocker'
    )
      continue
    r.supervised = true
    dirty = true
    let recovery = ''
    if (backup || partial) {
      try {
        const { files, extra } = draft(s, t, r)
        recovery =
          'Restore ' +
          files.join(', ') +
          (extra.length ? ' · omit backup ' + extra.join(', ') : '')
      } catch {
        record(
          s,
          s.members.lead + ' needs a manual scope review for ' + t.id,
          t,
        )
        continue
      }
    }
    if (failedReview) {
      t.hash = r.hash
      t.batch = []
    }
    const diagnosis = add(s, {
      kind: 'unblock',
      owner: 'lead',
      title: 'Unblock ' + t.id + ' · ' + s.members[t.owner],
      parent: t.id,
      check: t.check,
      priority: 8,
      reason: recovery || 'Diagnose blocked handoff',
      input: [
        t.title,
        t.reason,
        recovery,
        r.blocker || '',
        failedReview
          ? 'Blocked independent review. You can delegate repairs inside repairScope using action repair. The service will rerun all checks and independent review.'
          : '',
        failedReview ? r.results! : '',
        earlier
          ? 'Prior intervention did not resolve this. Diagnose why and provide a different approach. Previous advice: ' +
            earlier.summary
          : '',
      ].filter(Boolean),
    })
    t.stage = 'Waiting'
    t.reason = s.members.lead + ' is investigating ' + diagnosis.id
    record(
      s,
      s.members.lead +
        ' picked up ' +
        t.id +
        ' · ' +
        (recovery || 'inspect blocker'),
      t,
    )
  }
  return dirty
}
export function resolveBlock(s: State, t: Task, ok: boolean) {
  const original = task(s, t.parent!)
  if (original.stage !== 'Waiting') throw Error('Recovery superseded')
  if (ok) {
    t.stage = 'Done'
    t.reason = 'Recovery plan sent'
    record(
      s,
      s.members.lead +
        ' unblocked ' +
        original.id +
        ' · ' +
        s.members[original.owner] +
        ' will verify the handoff',
      t,
    )
  } else {
    t.stage = 'Stopped'
    t.reason = t.summary || 'Lead needs help'
    original.reason = 'Waiting on ' + t.id + ' · ' + t.reason
    record(s, s.members.lead + ' needs help with ' + original.id, t)
  }
}
