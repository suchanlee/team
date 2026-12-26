import { comparePriority, type Task } from './model.ts'

export type LinkKind = 'requires' | 'conflict' | 'source'
export type Link = { from: string; to: string; kind: LinkKind }
export type Vertex = {
  id: string
  items: Task[]
  x: number
  y: number
  layer: number
}
export const cardWidth = 236,
  cardHeight = 84,
  pitch = cardWidth + 66,
  row = cardHeight + 18

// Edges point from prerequisite to consumer. A parent waiting for a helper
// consumes the handoff. A requested review instead consumes the parent's work.
export function relations(tasks: Task[]) {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const links: Link[] = []
  const seen = new Set<string>()
  const join = (from: string, to: string, kind: LinkKind) => {
    const key = from + '>' + to
    if (from === to || seen.has(key) || !byId.has(from) || !byId.has(to)) return
    seen.add(key)
    links.push({ from, to, kind })
  }
  const lead = tasks.find((t) => t.kind === 'lead')
  for (const t of tasks) {
    for (const id of t.deps)
      join(
        id,
        t.id,
        t.kind === 'integrate' && t.conflicts?.length ? 'conflict' : 'requires',
      )
    if (t.parent) {
      if (t.kind === 'review') join(t.parent, t.id, 'requires')
      else join(t.id, t.parent, 'requires')
    }
  }
  for (const t of tasks) {
    // A check that generates repairs is one recurring task. Its next run
    // depends on those repairs, so never draw an edge back to them.
    if (t.reportedBy && t.reportedBy !== t.parent)
      join(t.reportedBy, t.id, 'source')
    else if (lead && !t.parent && t.kind === 'engineer' && !t.origin)
      join(lead.id, t.id, 'source')
  }
  return links
}
export function trace(id: string, links: Link[]) {
  const related = new Set([id])
  for (const reverse of [false, true]) {
    const pending = [id],
      visited = new Set<string>()
    while (pending.length) {
      const node = pending.pop()!
      if (visited.has(node)) continue
      visited.add(node)
      related.add(node)
      for (const edge of links)
        if ((reverse ? edge.to : edge.from) === node)
          pending.push(reverse ? edge.from : edge.to)
    }
  }
  return related
}

export function layout(
  tasks: Task[],
  opts: {
    all?: boolean
    expanded?: boolean
    unfold?: string[]
    focus?: string
  } = {},
) {
  const raw = relations(tasks)
  const open = new Set(tasks.filter((t) => t.stage !== 'Done').map((t) => t.id))
  const visible = opts.focus
    ? trace(opts.focus, raw)
    : opts.all || !open.size
      ? new Set(tasks.map((t) => t.id))
      : new Set(open)
  // In the open view retain the reporting task for context, even after it finishes.
  if (!opts.focus && !opts.all)
    for (const e of raw)
      if (
        (e.kind === 'source' ||
          e.kind === 'conflict' ||
          tasks.some((t) => t.id === e.to && t.kind === 'integrate')) &&
        open.has(e.to)
      )
        visible.add(e.from)
  const items = tasks.filter((t) => visible.has(t.id))
  const links = raw.filter((e) => visible.has(e.from) && visible.has(e.to))
  const parents = new Map(items.map((t) => [t.id, [] as string[]]))
  const children = new Map(items.map((t) => [t.id, [] as string[]]))
  for (const { from, to } of links) {
    parents.get(to)!.push(from)
    children.get(from)!.push(to)
  }
  const queue = items.filter((t) => !parents.get(t.id)!.length).map((t) => t.id)
  const degree = new Map(items.map((t) => [t.id, parents.get(t.id)!.length]))
  const ancestors = new Map<string, Set<string>>()
  const layers = new Map<string, number>()
  for (const id of queue) {
    const prev = parents.get(id)!
    const family = new Set(prev)
    for (const p of prev) for (const a of ancestors.get(p)!) family.add(a)
    ancestors.set(id, family)
    layers.set(id, Math.max(0, ...prev.map((p) => layers.get(p)! + 1)))
    for (const child of children.get(id)!) {
      const n = degree.get(child)! - 1
      degree.set(child, n)
      if (!n) queue.push(child)
    }
  }
  // Keep all direct links available in the inspector. Omit visual shortcuts
  // when a longer path already connects the two tasks.
  const cycle = items.some((t) => !layers.has(t.id))
  const paths = cycle
    ? []
    : links.filter(
        (e) => !parents.get(e.to)!.some((p) => ancestors.get(p)!.has(e.from)),
      )
  const groups = new Map<string, Vertex>(),
    lookup = new Map<string, Vertex>()
  for (const t of items) {
    const neighbors = links
      .filter((e) => e.to === t.id || e.from === t.id)
      .map((e) =>
        [
          e.kind,
          e.from === t.id ? 'out' : 'in',
          e.from === t.id ? e.to : e.from,
        ].join(':'),
      )
      .sort()
    const id =
      !opts.expanded &&
      neighbors.length &&
      ['Ready', 'Done'].includes(t.stage) &&
      t.id !== opts.focus &&
      !opts.unfold?.includes(t.id) &&
      t.kind !== 'audit'
        ? [t.stage, t.kind, ...neighbors].join('|')
        : t.id
    const node = groups.get(id) || {
      id,
      items: [] as Task[],
      x: 0,
      y: 0,
      layer: layers.get(t.id) ?? 0,
    }
    node.items.push(t)
    groups.set(id, node)
    lookup.set(t.id, node)
  }
  const nodes = [...groups.values()]
  const unique = new Map<string, Link>()
  for (const edge of paths) {
    const from = lookup.get(edge.from)!.id,
      to = lookup.get(edge.to)!.id
    unique.set(from + '>' + to, { ...edge, from, to })
  }
  const edges = [...unique.values()]
  const columns: Vertex[][] = []
  for (const node of nodes) {
    node.items.sort(comparePriority)
    ;(columns[node.layer] ??= []).push(node)
  }
  const rows = Math.max(1, ...columns.map((col) => col.length))
  for (const [i, col] of columns.entries()) {
    const center = (v: Vertex) => {
      const prev = edges
        .filter((e) => e.to === v.id)
        .map((e) => groups.get(e.from)!.y)
      return prev.length
        ? prev.reduce((a, b) => a + b, 0) / prev.length
        : Infinity
    }
    if (i) col.sort((a, b) => center(a) - center(b))
    col.forEach((node, j) => {
      node.x = 28 + pitch * i
      node.y = 30 + ((rows - col.length) / 2 + j) * row
    })
  }
  return {
    nodes: columns.flat(),
    edges,
    groups,
    links,
    cycle,
    width: Math.max(1, columns.length) * pitch - 10,
    height: rows * row + 42,
    count: items.length,
  }
}
