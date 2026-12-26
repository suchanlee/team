import type { Effort, Execution } from './reasoning.ts'
import type { Binding, Entry } from './space.ts'
export const stages = [
  'Ready',
  'Running',
  'Waiting',
  'Review',
  'Done',
  'Stopped',
] as const
export const priorities = ['P0', 'P1', 'P2', 'P3'] as const
export type Priority = (typeof priorities)[number]
export function rank(t: Task): Priority {
  if (typeof t.priority === 'string') return t.priority
  return t.priority > 0 || t.kind === 'unblock'
    ? 'P0'
    : t.repairBase || t.kind === 'check'
      ? 'P1'
      : 'P2'
}
export const comparePriority = (a: Task, b: Task) =>
  rank(a).localeCompare(rank(b)) || a.created - b.created
export type Stage = (typeof stages)[number] | 'Dismissed'
export interface Task {
  id: string
  project: string
  kind:
    | 'integrate'
    | 'diagnose'
    | 'audit'
    | 'lead'
    | 'engineer'
    | 'helper'
    | 'review'
    | 'check'
    | 'clarify'
    | 'unblock'
  owner: string
  title: string
  files: string[]
  deps: string[]
  parent?: string
  dismissed?: { at: number; reason: string; by: string; requested: boolean }
  milestone?: string
  conflicts?: string[]
  repairBase?: string
  check: string
  stage: Stage
  reason: string
  priority: number | Priority
  origin?: 'operator' | 'finding'
  reportedBy?: string
  batchPlan?: { group: string; resolver: string; instructions: string }
  effort?: Effort
  permit?: number
  hold?: string
  operatorHold?: boolean
  interrupt?: { gen: number; owner: string; restart: boolean; text: string }
  pending?: boolean
  batch?: string[]
  auditBase?: string
  area?: string
  gen: number
  created: number
  summary: string
  input: string[]
  runs: Run[]
  hash?: string
  decision?: {
    question: string
    options: string[]
    answer?: string
    at: number
    answered?: number
  }
  applied?: string[]
}
export interface Run {
  execution?: Execution
  id: string
  gen: number
  start: number
  report?: string
  cohort?: string[]
  phase?: 'merge' | 'verify' | 'publish' | 'repair'
  specialists?: {
    execution?: Execution
    role: string
    owner: string
    thread?: string
    summary?: string
  }[]
  failures?: { hash: string; members: string[]; result: string }[]
  activity?: string
  activityAt?: number
  blocker?: string
  supervised?: boolean
  nudged?: boolean
  checkInAt?: number
  assistedAt?: number
  assistance?: string
  nudgeFailed?: boolean
  end?: number
  thread?: string
  turn?: string
  dir?: string
  base?: string
  hash?: string
  diff?: string
  changed?: string[]
  error?: string
  results?: string
  checksPassed?: boolean
  messages: string[]
  tokens?: number
  refs?: string[]
  outcome?: string
}
export interface IntegrationPolicy {
  width: number
  resolver: string
  verification: 'targeted' | 'full'
  order: string[]
}
export interface Milestone {
  id: string
  title: string
  files: string[]
  summary?: string
}
export interface Project {
  space?: {
    id?: string
    root?: string
    requested?: boolean
    disabled?: string[]
    error?: string
  }
  milestones?: Milestone[]
  id: string
  goal: string
  source: string
  repo: string
  rev: string
  check: string
  integration?: string
  accepted?: number
  result?: string
  closed?: boolean
  stall?: string
  management?: {
    execution?: Execution
    thread?: string
    pages?: string
    seen?: string
    at?: number
    busy?: string
    epoch?: number
    pipeline?: IntegrationPolicy
    dispatchFindings?: boolean
    coverage?: Record<string, string>
    heartbeat?: number
    latest?: { at: number; text: string }
    summary?: string
    error?: string
    retryAt?: number
    context?: string[]
  }
}
export interface Proposal {
  key: string
  action: 'steer' | 'issue' | 'priority' | 'reassign'
  id: string
  version: number
  value: string
  extra: string
  priority: Priority
  applied?: string
  delivery?: 'live' | 'queued'
}
export interface ChatMessage {
  execution?: Execution
  key: string
  project: string
  member: string
  task?: string
  read?: boolean
  text: string
  at: number
  started?: number
  thread?: string
  turn?: string
  pages?: string
  progress?: string
  reply?: string
  actions?: Proposal[]
  error?: string
  end?: number
}
export interface State {
  archive?: Task[]
  chats?: ChatMessage[]
  principal?: string
  seq: number
  members: Record<string, string>
  projects: Project[]
  tasks: Task[]
  events: { at: number; text: string; task?: string; run?: string }[]
  paused: boolean
  pages: Record<string, Binding>
  outbox: Entry[]
  commands: string[]
}
export const initial = (): State => ({
  seq: 0,
  members: { lead: 'Iris', maya: 'Maya', kai: 'Kai', zoe: 'Zoe', noah: 'Noah' },
  projects: [],
  tasks: [],
  events: [],
  paused: false,
  pages: {},
  outbox: [],
  commands: [],
})
export function record(s: State, text: string, t?: Task) {
  s.events.unshift({
    text,
    task: t?.id,
    at: Date.now(),
    run: t?.runs.at(-1)?.id,
  })
  s.events.length = Math.min(s.events.length, 500)
}
export function add(
  s: State,
  fields: Partial<Task> & Pick<Task, 'kind' | 'title' | 'owner'>,
) {
  const t: Task = {
    id: 'E' + (s.tasks.length + 1),
    project: s.projects.at(-1)!.id,
    files: [],
    deps: [],
    check: '',
    stage: 'Ready',
    reason: '',
    priority: 0,
    gen: 0,
    created: Date.now(),
    summary: '',
    input: [],
    runs: [],
    ...fields,
  }
  s.tasks.push(t)
  record(s, 'Assigned to ' + s.members[t.owner] + ' · ' + t.title, t)
  return t
}
export const current = (s: State) =>
  s.tasks.filter(
    (t) => t.project === s.projects.at(-1)?.id && t.stage !== 'Dismissed',
  )
export const task = (s: State, id: string) => {
  const t = s.tasks.find((x) => x.id === id)
  if (!t) throw Error('Unknown task')
  return t
}
export const children = (s: State, t: Task) =>
  s.tasks.filter((x) => x.parent === t.id && x.stage !== 'Dismissed')
export const subtree = (s: State, t: Task): Task[] => [
  t,
  ...children(s, t).flatMap((c) => subtree(s, c)),
]
export const lead = (t: Task) =>
  ['lead', 'clarify', 'unblock', 'integrate', 'diagnose'].includes(t.kind)
export function demo() {
  const s = initial()
  s.projects.push({
    id: 'demo',
    goal: 'Export v2',
    check: 'node --test',
    source: 'Export v2',
    rev: 'e52a1c7',
    repo: '',
  })
  const owners = Object.keys(s.members).slice(1)
  for (const [i, title] of [
    'CSV encoder',
    'Export endpoint',
    'Date controls',
    'Regression suite',
  ].entries()) {
    const owner = owners[i]
    add(s, {
      owner,
      title,
      priority: priorities[i % 2],
      kind: 'engineer',
      stage: 'Running',
      summary: [
        'I’m testing CSV fields with commas and quotes. I can finish the encoder once we settle on the export formats.',
        'I’m connecting the download endpoint to the encoder and checking the response headers.',
        'I’m checking that the selected date range includes the last day in every time zone.',
        'I’m testing downloads with empty results and large exports.',
      ][i],
      check: 'node --test',
    })
    add(s, {
      owner,
      title: [
        'Column order',
        'Content type',
        'Range defaults',
        'Boundary cases',
      ][i],
      kind: 'engineer',
      stage: 'Waiting',
      reason: i < 2 ? 'D1' : 'D2',
      decision:
        i % 2 === 0
          ? {
              question: i ? 'Default date range?' : 'Which export formats?',
              options: i ? ['30 days', 'Quarter'] : ['CSV', 'CSV + JSON'],
              at: Date.now(),
            }
          : undefined,
    })
    add(s, {
      owner,
      title: ['File naming', 'Job queue', 'Locale strings', 'CI fixtures'][i],
      kind: 'engineer',
      priority: priorities[i],
      stage: 'Ready',
    })
    add(s, {
      owner,
      title: ['Schema audit', 'Auth checks', 'Empty state', 'Test matrix'][i],
      kind: 'engineer',
      stage: i % 2 ? 'Review' : 'Done',
      summary:
        i === 0
          ? 'I checked the export schema. Each column has a stable key, so we can preserve the order users choose.'
          : i === 2
            ? 'I added an empty state for date ranges with no matching records.'
            : '',
    })
  }
  for (let i = 0; i < 6; i++)
    add(s, {
      kind: 'helper',
      owner: owners[i % 4],
      parent: 'E' + (4 * (i % 4) + 1),
      title: [
        'Quotes',
        'API tests',
        'Time zones',
        'Load test',
        'Unicode',
        'Retries',
      ][i],
      stage: i < 4 ? 'Running' : 'Ready',
    })
  return s
}

// Socket replies and read-only dashboard refreshes share the same projection.
export function dashboard(s: State, seq?: number) {
  if (s.seq === seq) return { seq }
  const view = {
    ...s,
    principal: undefined,
    commands: [],
    tasks: current(s),
    archive: s.tasks.filter(
      (t) => t.project === s.projects.at(-1)?.id && t.stage === 'Dismissed',
    ),
    outbox: s.outbox
      .filter((x) => !x.delivered && !x.withheld)
      .map((x) => ({ ...x, body: '' })),
    events: s.events.slice(0, 80),
  }
  return { seq: s.seq, state: view }
}
