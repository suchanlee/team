import type { Task, Run, State } from './model.ts'

export const levels = ['low', 'medium', 'high', 'xhigh', 'max'] as const
export type Effort = (typeof levels)[number]
export type Policy = { effort: Effort; reason: string; helpers?: boolean }
export const model = 'gpt-6.3-astra'

export interface Child {
  id: string
  name: string
  model?: string
  effort?: string
  state: 'running' | 'completed' | 'interrupted' | 'failed' | 'closed'
  events: { at: number; action: string }[]
}
export interface Execution {
  model: string
  effort: Effort
  steps: {
    effort: Effort
    reason: string
    at: number
    turn?: string
    tokens?: number
  }[]
  children: Child[]
}
export function nextLevel(level: Effort) {
  return levels[levels.indexOf(level) + 1] as Effort | undefined
}
const complex =
  /concurren|synchroniz|cross[- ]|data loss|recovery|persistence|race condition|undo|transaction|regression|atomic|migration|reconcil|conflicting|nested/i
const architecture =
  /architectur|redesign|across (multiple|all) (modules|systems)|schema migration|storage engine/i
export function messagePolicy(text: string | undefined, lead: boolean): Policy {
  if (!text) return { effort: 'high', reason: 'Team scheduling', helpers: true }
  if (architecture.test(text))
    return {
      effort: 'xhigh',
      reason: 'Architecture and planning',
      helpers: lead,
    }
  if (
    text.length < 180 &&
    /\b(status|progress|working on|what.s next|what changed|how far|how many|update me|what have you)\b/i.test(
      text,
    ) &&
    !/\b(steer|dismiss|assign|restart|implement|fix|design|debug)\b/i.test(text)
  )
    return { effort: 'low', reason: 'Quick status question' }
  return {
    effort: lead || complex.test(text) ? 'high' : 'medium',
    reason: lead ? 'Lead direction' : 'Engineer conversation',
    helpers: lead,
  }
}

// repairBase pins a checkout for every finding after the first review.
// Only actual verification or diagnosis findings imply a repair.
export function fromReview(s: State, t: Task) {
  if (!t.repairBase || t.origin === 'operator') return false
  if (!t.reportedBy) return !t.origin
  const source = s.tasks.find(
    (x) => x.project === t.project && x.id === t.reportedBy,
  )
  return !!source && ['check', 'unblock', 'diagnose'].includes(source.kind)
}

export function assignmentPolicy(s: State, t: Task) {
  return taskPolicy(t, fromReview(s, t) ? 'repair' : undefined)
}

export function taskPolicy(
  t: Task,
  role?: 'conflict' | 'repair',
  scope = t.files,
): Policy {
  const previous = t.runs.filter((r) => r.end)
  const failed = (r: Run) =>
    !!r.error ||
    r.outcome === 'blocked' ||
    r.outcome === 'invalid plan' ||
    r.checksPassed === false
  let effort: Effort = 'medium',
    reason = 'Scoped implementation'
  const helpers = [
    'lead',
    'engineer',
    'helper',
    'audit',
    'check',
    'review',
  ].includes(t.kind)
  if (
    role === 'repair' &&
    (t.runs.at(-1)?.failures?.filter((f) => f.members.length === 1).length ||
      0) >= 2
  ) {
    effort = 'max'
    reason = 'Repeated isolated verification failures'
  } else if (role === 'repair') {
    effort = 'high'
    reason = 'Regression repair'
  } else if (role === 'conflict' || t.kind === 'integrate') {
    const mechanical =
      scope.length > 0 &&
      scope.every((f) => /\.(md|txt|snap)$|\.(test|spec)\.[jt]sx?$/i.test(f))
    effort = mechanical ? 'medium' : 'high'
    reason = mechanical
      ? 'Focused test or document merge'
      : 'Semantic conflict resolution'
  } else if (t.kind === 'lead' || t.kind === 'check') {
    effort = 'xhigh'
    reason =
      t.kind === 'lead' ? 'Milestone planning' : 'Independent verification'
  } else if (['review', 'audit', 'unblock', 'diagnose'].includes(t.kind)) {
    effort = 'high'
    reason = 'Review or diagnosis'
  } else if (architecture.test(t.title) || scope.length >= 6) {
    effort = 'xhigh'
    reason = 'Cross-cutting design'
  } else if (
    scope.filter(
      (path) => !/(?:^|[./])(test|spec)s?[./]|\.(md|snap)$/i.test(path),
    ).length >= 3 ||
    complex.test(t.title) ||
    t.priority === 'P0'
  ) {
    effort = 'high'
    reason = 'Complex or high-risk change'
  } else if (!scope.length) {
    effort = 'low'
    reason = 'Focused investigation'
  }
  if (t.effort && levels.indexOf(t.effort) > levels.indexOf(effort)) {
    effort = t.effort
    reason = 'Assigned by lead or parent'
  }
  const last = previous.at(-1)
  if (last && failed(last)) {
    const prior = previous.at(-2)
    if (prior && failed(prior)) {
      effort = 'max'
      reason = 'Repeated unresolved failures'
    } else {
      const base = last.execution?.effort || effort
      const higher = nextLevel(base) || 'max'
      if (levels.indexOf(higher) > levels.indexOf(effort)) effort = higher
      reason = 'Escalated after failed handoff'
    }
  }
  return { effort, reason, helpers }
}

export function executionLabel(x: Execution) {
  const n = x.children.length
  const running = x.children.filter((c) => c.state === 'running').length
  return [
    x.model,
    x.effort,
    n
      ? running
        ? running + '/' + n + ' active'
        : n + ' helper' + (n === 1 ? '' : 's')
      : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

// The app server emits lifecycle events for native agents and tool receipts
// for older runtimes. Only keep public metadata, never the child transcript.
export function observeChild(x: Execution, item: any) {
  const activity = item.type === 'subAgentActivity'
  if (!activity && item.type !== 'collabAgentToolCall') return
  const ids: string[] = activity
    ? [item.agentThreadId]
    : item.receiverThreadIds || []
  for (const id of ids) {
    if (!id) continue
    let child = x.children.find((c) => c.id === id)
    if (!child) {
      child = { id, name: id.slice(-8), state: 'running', events: [] }
      x.children.push(child)
    }
    if (item.agentPath) child.name = item.agentPath.replace(/^\/root\//, '')
    if (item.model) child.model = item.model
    if (item.reasoningEffort) child.effort = item.reasoningEffort
    const action = activity ? item.kind : item.tool
    const state = item.agentsStates?.[id]?.status
    if (
      action === 'interrupted' ||
      action === 'interruptAgent' ||
      state === 'interrupted'
    )
      child.state = 'interrupted'
    else if (action === 'closeAgent' || state === 'shutdown')
      child.state = 'closed'
    else if (state === 'errored' || state === 'notFound') child.state = 'failed'
    else if (action === 'completed' || state === 'completed')
      child.state = 'completed'
    else if (action !== 'wait') child.state = 'running'
    child.events.push({ at: Date.now(), action })
  }
  return ids.length > 0
}
