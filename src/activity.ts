import { current, type State, type Task, type Run } from './model.ts'

// Keep an agent's public text separate from shell and scheduler messages.
// A recurring review reuses its task. Only the latest turn owns task.summary.
export function handoff(t: Task, r?: Run) {
  if (!r) return t.summary
  if (!r.end || !r.outcome) return ''
  if (t.kind === 'integrate') return r === t.runs.at(-1) ? t.summary : ''
  return r.messages.at(-1) || ''
}

export function progress(r: Run) {
  if (!r.report) return ''
  return r.messages.findLast((m) => m.startsWith(r.report!)) || r.report
}

export function excerpt(source: string) {
  const line = source
    .replace(/\s+/g, ' ')
    .replace(/\*\*|`/g, '')
    .trim()
  if (line.length <= 220) return line
  const cut = line.slice(0, 219)
  const stop = cut.match(/.*[.!?](?=\s)/)?.[0]
  return stop && stop.length > 65 ? stop : cut.replace(/\s+\S*$/, '') + '…'
}

type Post = {
  task: Task
  run?: Run
  at: number
  active: boolean
  status: string
  body: string
  tone: 'live' | 'attention' | 'done' | 'note'
}

function question(task: Task, run?: Run): Post {
  const decision = task.decision!
  return {
    task,
    run,
    at: decision.answered || decision.at,
    active: false,
    status: decision.answer ? 'Answered' : 'Needs you',
    tone: decision.answer ? 'note' : 'attention',
    body: decision.answer
      ? excerpt(decision.question) +
        ' You replied “' +
        excerpt(decision.answer) +
        '”'
      : excerpt(decision.question),
  }
}

export function activity(s: State) {
  const list = current(s)
  const posts: Post[] = []
  const latest = s.projects.at(-1)?.management?.latest
  const planner = list.find((t) => t.kind === 'lead')
  if (latest && planner)
    posts.push({
      task: planner,
      at: latest.at,
      active: false,
      status: 'Directing',
      tone: 'note',
      body: excerpt(latest.text),
    })
  const merges = new Map(
    list.filter((t) => t.kind === 'integrate').map((t) => [t.deps[0], t]),
  )
  for (const task of list) {
    const latest = task.runs.at(-1)
    // The interactive sample has no runtime threads.
    if (!latest && task.project === 'demo') {
      const active = task.stage === 'Running'
      if (task.decision) posts.push(question(task))
      else if (task.summary && (active || task.stage === 'Done'))
        posts.push({
          task,
          at: task.created,
          active,
          status: active ? 'Working' : 'Done',
          tone: active ? 'live' : 'done',
          body: task.summary,
        })
    }
    for (const run of task.runs) {
      const active = run === latest && !run.end && task.stage === 'Running'
      const failed =
        !!run.error ||
        run.outcome === 'blocked' ||
        run.outcome === 'regression' ||
        (run === latest && task.stage === 'Stopped')
      const merge = merges.get(task.id)
      const agentMerge = task.kind === 'integrate' && !!task.conflicts?.length
      // A clean automatic merge is a result of the writer's handoff, not a
      // message from the lead. Keep failed checks visible even without a turn.
      if (task.kind === 'integrate' && !agentMerge && !failed) continue
      let body = handoff(task, run)
      let status = 'Done'
      let tone: Post['tone'] = 'done'
      if (active) {
        status = agentMerge
          ? 'Resolving conflict'
          : task.kind === 'check'
            ? 'Reviewing'
            : task.kind === 'audit'
              ? 'Investigating'
              : 'Working'
        tone = 'live'
        body = progress(run)
      } else if (failed) {
        tone = 'attention'
        status =
          run.outcome === 'regression'
            ? 'Checks failed'
            : run.error === 'Cancelled'
              ? 'Cancelled'
              : 'Blocked'
        body = run.blocker || body
      } else if (run.outcome === 'ask' && task.decision) {
        posts.push(question(task, run))
        continue
      } else if (run.outcome === 'repair') {
        tone = 'attention'
        status = 'Found issues'
      } else if (run.outcome === 'verified') {
        status = 'Verified'
      } else if (run.outcome === 'plan' || run.outcome === 'delegate') {
        status = run.outcome === 'plan' ? 'Planned' : 'Delegated'
        tone = 'note'
      } else if (agentMerge) {
        status = 'Resolved'
      } else if (run.outcome === 'done' && run === latest && merge) {
        if (merge.runs.at(-1)?.checksPassed === false) {
          status = 'Checks failed'
          tone = 'attention'
        } else if (merge.stage === 'Done') status = 'Merged'
        else status = 'Handed off'
      }
      if (!body && !failed && !active) continue
      posts.push({
        task,
        run,
        at: run.end || run.start,
        active,
        status,
        tone,
        body: excerpt(body),
      })
    }
  }
  return posts.sort(
    (a, b) => Number(b.active) - Number(a.active) || b.at - a.at,
  )
}
