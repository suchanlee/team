import { current, type Milestone, type State } from './model.ts'

// Seed existing projects from the original plan. Persist membership so a
// later finding or a renamed milestone cannot move historical deliveries.
export function assignMilestones(s: State) {
  const p = s.projects.at(-1)
  if (!p?.management || p.closed) return false
  const issues = current(s).filter((t) => t.kind === 'engineer')
  if (!issues.length) return false
  let changed = false
  if (!p.milestones?.length) {
    const roots = issues.filter((t) => !t.origin && !t.parent)
    p.milestones = (roots.length ? roots : [issues[0]]).map((t, i) => {
      const id = 'M' + (i + 1)
      t.milestone = id
      return {
        id,
        title: t.title.split(/[.\n]/)[0].slice(0, 100) || id,
        files: [...t.files],
      }
    })
    changed = true
  }
  const plan = p.milestones
  for (const t of issues) {
    if (t.milestone) continue
    const area = t.files
      .map((file) => plan.find((m) => m.files.includes(file)))
      .find(Boolean)
    const origin = issues.find((x) => x.id === t.reportedBy)
    t.milestone =
      area?.id ||
      origin?.milestone ||
      (plan.length === 1 ? plan[0].id : 'unassigned')
    changed = true
  }
  return changed
}

export function setMilestone(
  s: State,
  id: string,
  text: string,
  ids: string[],
  files: string[],
) {
  const p = s.projects.at(-1)!,
    plan = p.milestones ?? []
  const [name, ...notes] = text.split('\n')
  const target = plan.find((m) => m.id === id)
  if (id && !target) throw Error('Unknown milestone')
  if (!name.trim() || name.length > 110)
    throw Error('Give a short outcome title')
  const issues = current(s).filter((t) => t.kind === 'engineer')
  const selected = ids.map((key) => issues.find((t) => t.id === key))
  if (
    selected.some((t) => !t) ||
    files.some((f) => !issues.some((t) => t.files.includes(f)))
  )
    throw Error('Choose existing issues and project files')
  const m: Milestone = target || {
    id: 'M' + (plan.length + 1),
    title: name,
    files: [],
  }
  m.title = name.trim()
  if (notes.length) m.summary = notes.join(' ').trim().slice(0, 280)
  if (files.length) {
    for (const other of plan)
      other.files = other.files.filter((f) => !files.includes(f))
    m.files = [...new Set(files)]
  }
  if (!target) plan.push(m)
  p.milestones = plan
  for (const t of selected) t!.milestone = m.id
  return m
}

export function milestones(s: State) {
  const list = current(s)
  const merges = new Map(
    list.filter((t) => t.kind === 'integrate').map((t) => [t.deps[0], t]),
  )
  const discarded = new Set(
    (s.archive ?? s.tasks.filter((t) => t.dismissed))
      .filter((t) => t.kind === 'integrate')
      .map((t) => t.deps[0]),
  )
  const plan: Milestone[] = [...(s.projects.at(-1)?.milestones || [])]
  const writing = list.some((t) => t.kind === 'engineer' && t.files.length)
  const rows = list
    .filter(
      (t) =>
        t.kind === 'engineer' &&
        (!writing || t.files.length || t.milestone !== 'unassigned') &&
        !discarded.has(t.id),
    )
    .map((issue) => {
      const job = merges.get(issue.id) || issue
      const delivered = job.stage === 'Done' && issue.stage === 'Done'
      const blocked =
        !delivered &&
        (job.stage === 'Stopped' ||
          !!job.hold ||
          !!(job.decision && !job.decision.answer))
      const active = !delivered && !blocked && job.stage === 'Running'
      const id = plan.find((m) => m.id === issue.milestone)?.id || 'unassigned'
      return { id, issue, job, delivered, blocked, active }
    })
  if (rows.some((r) => r.id === 'unassigned'))
    plan.push({
      id: 'unassigned',
      title: plan.length ? 'Needs a milestone' : 'Project work',
      files: [],
    })
  return plan.map((m) => {
    const items = rows.filter((row) => row.id === m.id)
    const delivered = items.filter((x) => x.delivered).length
    const blocked = items.filter((x) => x.blocked).length
    const active = items.filter((x) => x.active).length
    const total = items.length
    const status = !total
      ? 'Planned'
      : delivered === total
        ? 'Delivered'
        : blocked
          ? 'Blocked'
          : active
            ? 'In progress'
            : 'Queued'
    return { ...m, items, total, delivered, blocked, active, status }
  })
}
