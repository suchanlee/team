import { current, type Task, type State } from './model.ts'
export function elapsed(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return seconds + 's'
  const minutes = Math.floor(seconds / 60)
  return minutes < 60
    ? minutes + 'm ' + (seconds % 60) + 's'
    : Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm'
}
export function detail(t: Task) {
  const r = t.runs.at(-1)
  if (t.stage === 'Stopped') return t.reason
  if (t.stage === 'Running') {
    const activity = r?.activity
    if (activity && !activity.endsWith('thread')) return activity
    if (t.kind === 'check')
      return r?.results
        ? r.checksPassed
          ? 'Checking the changes against the objective'
          : 'Diagnosing failed checks'
        : 'Running integration checks'
    if (t.repairBase) return 'Applying review feedback'
    return t.kind === 'lead' ? 'Inspecting the repository' : t.title
  }
  return t.reason || t.title
}
export function waitReason(s: State, t: Task) {
  if (t.pending && t.parent) {
    const review = s.tasks.find((x) => x.id === t.parent)
    if (review)
      return (
        'Waiting on ' + review.id + ' · ' + review.stage + ' · ' + review.reason
      )
  }
  if (t.stage !== 'Waiting' || t.kind !== 'check') return t.reason
  const active = s.tasks
    .filter((x) => x.parent === t.id && !x.pending && x.stage !== 'Done')
    .map((x) => x.id)
  if (!active.length) return t.reason
  return (
    'Waiting on ' +
    active.slice(0, 3).join(', ') +
    (active.length > 3 ? ' +' + (active.length - 3) : '')
  )
}
// Count dispatchable implementation work separately from queued merges.
export function availability(s: State) {
  const list = current(s)
  if (s.paused || s.projects.at(-1)?.closed || !list.length) return ''
  const idle = Object.keys(s.members).filter(
    (id) =>
      id !== 'lead' && !list.some((t) => t.owner === id && t.stage !== 'Done'),
  ).length
  if (!idle) return ''
  const waiting = list.filter(
    (t) => ['engineer', 'helper'].includes(t.kind) && t.stage === 'Ready',
  )
  const ready = waiting.filter((t) =>
    t.deps.every((id) => list.some((d) => d.id === id && d.stage === 'Done')),
  ).length
  const running = (kind: Task['kind']) =>
    list.find((t) => t.kind === kind && t.stage === 'Running')
  const check = running('check')
  const reason = ready
    ? ready + ' ready for dispatch'
    : waiting.length
      ? waiting.length + ' awaiting prerequisites'
      : check
        ? 'No ready issues · Waiting for findings from ' + check.id
        : running('integrate')
          ? 'No ready issues · Integrating completed work'
          : running('audit')
            ? 'No ready issues · Checking for gaps'
            : running('lead')
              ? 'Planning in progress'
              : list.some((t) => t.stage === 'Review')
                ? 'Awaiting review'
                : 'No ready issues'
  return (
    idle +
    (idle === 1 ? ' engineer available' : ' engineers available') +
    ' · ' +
    reason
  )
}
export function overview(s: State, now: number) {
  const list = current(s),
    p = s.projects.at(-1),
    lead = s.members.lead
  const running = list.filter((x) => x.stage === 'Running')
  const blocked = list.filter((x) => x.stage === 'Stopped')
  const waiting = list.filter(
    (x) => x.stage === 'Waiting' && x.decision && !x.decision.answer,
  )
  const check = list.find((x) => x.kind === 'check')
  const rescue = list.find(
    (x) => x.kind === 'unblock' && ['Ready', 'Running'].includes(x.stage),
  )
  const repair = list.find((x) => x.repairBase && x.stage !== 'Done')
  const stale = running.find((t) => {
    const r = t.runs.at(-1)
    return r && now - (r.activityAt || r.start) > 180000
  })
  const assignments = list.filter((t) => t.kind === 'engineer' && !t.repairBase)
  const completed = assignments.filter((t) => t.stage === 'Done').length
  const summary = { running, blocked, assignments, completed }
  function state(
    label: string,
    body: string,
    next: string,
    target?: Task,
    attention = false,
  ) {
    return { ...summary, label, body, next, target, attention }
  }
  if (p?.closed)
    return state(
      p.accepted ? 'Accepted' : 'Closed',
      'Worktrees and evidence retained.',
      'Start a new objective.',
      check,
    )
  const manager = p?.management
  if (manager && !s.paused && !waiting.length && check?.stage !== 'Review') {
    const focus = blocked[0] || list.find((t) => t.stage === 'Ready' && !t.hold)
    if (manager.busy && focus)
      return state(
        blocked.length ? 'Recovering' : 'Scheduling',
        lead + ' · ' + manager.busy,
        focus.id + ' · ' + focus.title,
        focus,
      )
    if (manager.error)
      return state(
        'Lead retry',
        manager.error.slice(0, 220),
        'The service will retry automatically.',
        focus,
        true,
      )
    if (blocked.length && manager.summary)
      return state(
        'Blocked',
        blocked[0].id + ' · ' + blocked[0].reason,
        manager.summary.split('\n')[0],
        blocked[0],
        true,
      )
    if (!running.length && list.some((t) => t.hold))
      return state(
        'On hold',
        list.find((t) => t.hold)!.hold!,
        'Message ' + lead + ' to resume.',
        list.find((t) => t.hold),
      )
  }
  if (blocked.length) {
    const t = blocked[0]
    return state(
      'Blocked',
      s.members[t.owner] + ' · ' + t.id + ' · ' + t.reason,
      t.reason.startsWith('Recovery required')
        ? 'Inspect the previous attempt before retrying.'
        : t.kind === 'unblock'
          ? 'Open the lead’s diagnosis.'
          : 'Inspect the stopped attempt and retry when resolved.',
      t,
      true,
    )
  }
  if (check?.stage === 'Review')
    return state(
      'Ready for review',
      check.reason +
        ' · ' +
        (check.hash?.slice(0, 8) || '') +
        ' · ' +
        check.summary,
      'Review the changes and decide whether to accept.',
      check,
    )
  if (s.paused)
    return state(
      'Paused',
      running.length ? 'Current turns are finishing.' : 'New work is on hold.',
      'Resume dispatch to launch queued work.',
    )
  if (waiting.length)
    return state(
      'Needs you',
      waiting[0].decision!.question,
      'Answer below to unblock ' + s.members[waiting[0].owner] + '.',
      waiting[0],
      true,
    )
  if (p?.stall && !running.length)
    return state(
      'Blocked',
      p.stall,
      'Review the prerequisites identified by ' + lead + '.',
      list.find((t) => t.stage !== 'Done'),
      true,
    )
  if (stale)
    return state(
      'Quiet',
      s.members[stale.owner] + ' has had no activity for over 3 minutes.',
      stale.runs.at(-1)?.assistance ||
        (stale.runs.at(-1)?.nudgeFailed
          ? 'Check-in failed. Inspect the active turn.'
          : stale.runs.at(-1)?.nudged
            ? lead + ' requested a progress update.'
            : stale.runs.at(-1)?.turn
              ? 'The lead will check in on the next scan.'
              : 'Waiting for the next step to start. Inspect the attempt.'),
      stale,
      true,
    )
  if (rescue)
    return state(
      'Recovering',
      lead + ' is investigating ' + rescue.parent + ' · ' + rescue.reason,
      'Send a safe recovery plan back to the owner.',
      rescue,
    )
  const merge = running.find(
    (t) => t.kind === 'integrate' || t.kind === 'diagnose',
  )
  if (merge) {
    const phase = merge.runs.at(-1)?.phase
    const conflict = phase
      ? merge.reason.startsWith('Resolving')
      : !!merge.conflicts?.length
    const queued = list.filter(
      (t) => t.kind === 'integrate' && t.stage === 'Ready',
    ).length
    return state(
      merge.kind === 'diagnose'
        ? 'Diagnosing regression'
        : phase === 'repair'
          ? 'Repairing regression'
          : phase === 'verify'
            ? 'Verifying batch'
            : phase === 'publish'
              ? 'Combining batches'
              : conflict
                ? 'Resolving conflicts'
                : 'Integrating',
      lead + ' · ' + merge.title + ' · ' + detail(merge),
      phase
        ? 'Publish only after the combined revision passes all checks.'
        : 'Queued merges · ' +
            queued +
            '  /  Active issues · ' +
            running.filter((t) => t.kind === 'engineer').length +
            '  /  Verify every merge',
      merge,
    )
  }
  const audits = running.filter((x) => x.kind === 'audit')
  if (audits.length)
    return state(
      'Finding gaps',
      audits.length +
        ' coverage checks running · ' +
        list.filter((t) => t.origin === 'finding' && t.stage !== 'Done')
          .length +
        ' open findings',
      'Queue missing work and start independent fixes.',
      audits[0],
    )
  const changes = list.filter((t) => t.repairBase && t.stage !== 'Done')
  const implementing = changes.filter((t) => t.stage === 'Running')
  if (changes.some((t) => t.origin))
    return state(
      'Implementing',
      implementing.length +
        (implementing.length === 1
          ? ' issue running · '
          : ' issues running · ') +
        changes.filter((t) => t.stage === 'Ready').length +
        ' queued',
      'Merge and test each completed handoff.',
      implementing[0] || changes[0],
    )
  if (repair)
    return state(
      'Repairing',
      repair.input[0]?.split(/(?<=\.)\s/)[0] || repair.title,
      'Run the full checks again and review the new revision.',
      repair,
    )
  if (check?.stage === 'Running')
    return state(
      'Verifying',
      check.runs.at(-1)?.checksPassed === undefined
        ? 'Running the verification plan.'
        : check.runs.at(-1)?.checksPassed
          ? 'Checks passed. ' +
            s.members[check.owner] +
            ' is reviewing the integrated result.'
          : 'Checks failed. ' +
            s.members[check.owner] +
            ' is diagnosing the failure.',
      'Request a repair or send the result for your review.',
      check,
    )
  const resumed = running.find((t) =>
    list.some(
      (x) => x.kind === 'unblock' && x.parent === t.id && x.stage === 'Done',
    ),
  )
  if (resumed)
    return state(
      'Resumed',
      lead +
        ' unblocked ' +
        resumed.id +
        '. ' +
        s.members[resumed.owner] +
        ' is verifying the handoff.',
      'Combine the completed changes and run checks.',
      resumed,
    )
  if (running.some((x) => x.kind === 'lead'))
    return state(
      'Planning',
      lead + ' is inspecting the repository and choosing checks.',
      'Assign independent work in parallel.',
      running.find((x) => x.kind === 'lead'),
    )
  if (running.length)
    return state(
      'In progress',
      running.length + ' active · ' + lead + ' is monitoring handoffs.',
      'Combine the completed changes and run checks.',
      running[0],
    )
  if (list.some((t) => t.stage === 'Ready'))
    return state(
      'Queued',
      'Waiting for dispatch or a prerequisite.',
      'The lead will check for available work.',
    )
  return state(
    'Idle',
    'No active turns.',
    'Inspect waiting dependencies.',
    list.find((x) => x.stage === 'Waiting'),
    true,
  )
}
