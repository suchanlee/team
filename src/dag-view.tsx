import { useState, useRef, useMemo, useEffect } from 'react'
import { Layers, Minus, Plus } from 'lucide-react'
import {
  cardHeight,
  cardWidth,
  layout,
  relations,
  trace,
  type Vertex,
} from './dag.ts'
import { rank, type Task, type State } from './model.ts'
import { subject } from './console.tsx'

const labels = {
  requires: 'Prerequisite',
  conflict: 'Conflict',
  source: 'Source',
}
type Show = (id: string) => void

export function Connections({
  tasks,
  task,
  show,
}: {
  tasks: Task[]
  task: Task
  show: Show
}) {
  const links = relations(tasks)
  return (
    <>
      {(['Upstream', 'Downstream'] as const).map((title) => {
        const incoming = title === 'Upstream'
        const neighbors = links.filter((e) =>
          incoming ? e.to === task.id : e.from === task.id,
        )
        if (!neighbors.length) return null
        return (
          <details
            className="dag-links"
            key={title}
            open={neighbors.length <= 4}
          >
            <summary>
              {title} · {neighbors.length}
            </summary>
            {neighbors.map((e) => {
              const t = tasks.find((t) => t.id === (incoming ? e.from : e.to))!
              const description = subject(t)
              return (
                <button
                  key={t.id}
                  title={description}
                  onClick={() => show(t.id)}
                >
                  <i className={t.stage} />
                  {t.id}
                  <span>{description}</span>
                  <small>
                    {incoming
                      ? labels[e.kind]
                      : {
                          requires: 'Requires this',
                          conflict: 'Conflict',
                          source: 'Created',
                        }[e.kind]}
                  </small>
                </button>
              )
            })}
          </details>
        )
      })}
    </>
  )
}

function wire(a: Vertex, b: Vertex, height: number) {
  const x = a.x + cardWidth,
    y = a.y + cardHeight / 2,
    end = b.x - 3,
    z = b.y + cardHeight / 2
  if (b.layer === a.layer + 1)
    return `M${x} ${y} C${x + 34} ${y} ${end - 34} ${z} ${end} ${z}`
  // Route links that skip columns around intervening cards.
  const gutter = y + z > height ? height - 13 : 13
  return `M${x} ${y} C${x + 44} ${y} ${x + 8} ${gutter} ${x + 52} ${gutter} H${end - 52} C${end - 8} ${gutter} ${end - 44} ${z} ${end} ${z}`
}

export function DagView({
  s,
  selected,
  show,
}: {
  s: State
  selected: string
  show: Show
}) {
  const finished = s.tasks.every((t) => t.stage === 'Done')
  const [all, setAll] = useState(() =>
      s.tasks.every((t) => t.stage === 'Done' || t.kind === 'check'),
    ),
    [expanded, expand] = useState(false),
    [unfold, setUnfold] = useState<string[]>([])
  const [hover, highlight] = useState(''),
    [focus, isolate] = useState(''),
    [query, search] = useState('')
  const area = useRef<HTMLDivElement>(null)
  const [size, resize] = useState({ w: 0, h: 0 }),
    [zoom, setZoom] = useState<number | 'fit'>()
  const selection = s.tasks.find((t) => t.id === selected)
  const graph = useMemo(
    () => layout(s.tasks, { all, expanded, focus, unfold }),
    [s.tasks, all, expanded, focus, unfold],
  )
  const chosen = graph.nodes.find((n) => n.items.some((t) => t.id === selected))
  const active = graph.groups.has(hover) ? hover : chosen?.id
  const lit = active ? trace(active, graph.edges) : null
  const fit = Math.min(size.w / graph.width, size.h / graph.height, 1.15)
  const scale =
    zoom === 'fit' ? fit : (zoom ?? Math.max(size.w >= 810 ? 0.71 : 0.85, fit))
  const drag = useRef<{ x: number; y: number } | null>(null)
  useEffect(() => {
    const el = area.current!
    const observer = new ResizeObserver(() =>
      resize({ w: el.clientWidth, h: el.clientHeight }),
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  // A selection from Queue or the inspector may be outside the current slice.
  useEffect(() => {
    if (!selection) return
    if (!chosen) {
      isolate('')
      if (selection.stage === 'Done') setAll(true)
    } else if (chosen.items.length > 1) setUnfold((prev) => [...prev, selected])
  }, [selected, chosen, selection])
  useEffect(() => {
    const el = area.current
    if (!el) return
    const target =
      chosen ??
      graph.nodes.find((n) => n.items.some((t) => t.id === unfold.at(-1))) ??
      graph.nodes.find((n) => n.items[0].stage === 'Running')
    if (!target) {
      el.scrollTo(0, 0)
      return
    }
    el.scrollTo(
      (target.x + cardWidth / 2) * scale - el.clientWidth / 2,
      (target.y + cardHeight / 2) * scale - el.clientHeight / 2,
    )
  }, [
    selected,
    chosen?.x,
    chosen?.y,
    scale,
    size.w,
    focus,
    expanded,
    all,
    unfold,
  ])
  const matches = s.tasks.filter((t) =>
    [t.id, subject(t), s.members[t.owner], ...t.files]
      .join(' ')
      .toLowerCase()
      .includes(query.toLowerCase().trim()),
  )
  const grouped = graph.nodes.some((n) => n.items.length > 1)
  return (
    <section className="dag" aria-label="Task dependency graph">
      <div className="dag-tools flex mode">
        <button
          disabled={finished}
          data-on={!all && !finished && !focus}
          onClick={() => {
            isolate('')
            setAll(false)
            search('')
            show('')
          }}
        >
          Open
        </button>
        <button
          data-on={(all || finished) && !focus}
          onClick={() => {
            isolate('')
            setAll(true)
          }}
        >
          All
        </button>
        {focus ? (
          <button data-on="true" onClick={() => isolate('')}>
            Trace {focus} ×
          </button>
        ) : selection ? (
          <button onClick={() => isolate(selected)}>Trace {selected}</button>
        ) : null}
        <button
          onClick={() => {
            expand(grouped)
            setUnfold([])
            highlight('')
          }}
          disabled={!grouped && !expanded && !unfold.length}
        >
          <Layers />
          {grouped ? 'Expand all' : 'Group'}
        </button>
        <input
          type="search"
          aria-label="Find in DAG"
          placeholder="Find issue ↵"
          value={query}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || !query.trim() || !matches.length) return
            const exact = matches.find(
              (t) => t.id === query.trim().toUpperCase(),
            )
            show(
              (
                exact ||
                matches[(matches.indexOf(selection!) + 1) % matches.length]
              ).id,
            )
          }}
        />
        {query && <small>{matches.length} found</small>}
        <span className="grow" />
        <small>
          {graph.count} / {s.tasks.length} tasks
        </small>
        <div className="flex mode">
          <button
            aria-label="Zoom out"
            onClick={() => setZoom(Math.max(0.05, scale / 1.2))}
          >
            <Minus />
          </button>
          <button title="Reset zoom" onClick={() => setZoom(undefined)}>
            {Math.round(scale * 100)}%
          </button>
          <button
            aria-label="Zoom in"
            onClick={() => setZoom(Math.min(2, scale * 1.2))}
          >
            <Plus />
          </button>
          <button data-on={zoom === 'fit'} onClick={() => setZoom('fit')}>
            Fit
          </button>
        </div>
      </div>
      {graph.cycle && (
        <div role="alert">
          Circular dependencies detected. Inspect a task for its direct
          connections.
        </div>
      )}
      <div
        ref={area}
        className="dag-area"
        onPointerDown={(e) => {
          if (
            e.pointerType !== 'mouse' ||
            e.button !== 0 ||
            (e.target as HTMLElement).closest('button')
          )
            return
          const el = e.currentTarget
          drag.current = {
            x: e.clientX + el.scrollLeft,
            y: e.clientY + el.scrollTop,
          }
          el.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (drag.current)
            e.currentTarget.scrollTo(
              drag.current.x - e.clientX,
              drag.current.y - e.clientY,
            )
        }}
        onLostPointerCapture={() => {
          drag.current = null
        }}
      >
        <div
          className="dag-stage"
          style={{ width: graph.width * scale, height: graph.height * scale }}
        >
          <div
            className="dag-plane"
            style={{
              width: graph.width,
              height: graph.height,
              transform: 'scale(' + scale + ')',
            }}
          >
            <svg className="dag-wires" aria-hidden="true">
              <defs>
                {Object.keys(labels).map((k) => (
                  <marker
                    key={k}
                    id={k}
                    markerWidth="6"
                    markerHeight="6"
                    refX="5"
                    refY="3"
                    orient="auto"
                  >
                    <path className={k} d="M0 0L6 3L0 6Z" />
                  </marker>
                ))}
              </defs>
              {graph.edges.map((e) => (
                <path
                  key={e.from + '>' + e.to}
                  className={e.kind}
                  data-dim={lit && !(lit.has(e.from) && lit.has(e.to))}
                  d={wire(
                    graph.groups.get(e.from)!,
                    graph.groups.get(e.to)!,
                    graph.height,
                  )}
                  markerEnd={'url(#' + e.kind + ')'}
                />
              ))}
            </svg>
            {graph.nodes.map((n) => {
              const t = n.items[0],
                bundle = n.items.length > 1
              const files = [...new Set(n.items.flatMap((t) => t.files))]
              const file =
                files.length === 1
                  ? files[0]
                  : files.length
                    ? files.length + ' files'
                    : ''
              return (
                <button
                  className="dag-node"
                  key={n.id}
                  data-id={t.id}
                  data-stage={t.stage}
                  data-group={bundle}
                  data-conflict={!!t.conflicts?.length}
                  data-kind={t.kind}
                  data-dim={lit && !lit.has(n.id)}
                  style={{
                    left: n.x,
                    top: n.y,
                    width: cardWidth,
                    height: cardHeight,
                  }}
                  title={
                    bundle ? 'Expand ' + n.items.length + ' issues' : subject(t)
                  }
                  aria-pressed={n === chosen}
                  onMouseEnter={() => highlight(n.id)}
                  onMouseLeave={() => highlight('')}
                  onClick={() => {
                    if (bundle) {
                      show('')
                      setUnfold((prev) => prev.concat(n.items.map((t) => t.id)))
                      highlight('')
                    } else show(t.id)
                  }}
                >
                  <span className="dag-meta">
                    <i className={t.stage} />
                    <b>{bundle ? n.items.length + ' issues' : t.id}</b>
                    {t.kind === 'integrate' && t.conflicts?.length
                      ? t.stage === 'Done'
                        ? 'Resolved'
                        : 'Conflict'
                      : t.stage}
                    <span className="grow" />
                    {bundle ? (
                      <Layers />
                    ) : (
                      <strong className={rank(t)}>{rank(t)}</strong>
                    )}
                  </span>
                  <span className="dag-title">
                    {bundle ? t.id + ' · ' + subject(t) : subject(t)}
                  </span>
                  <span className="dag-meta">
                    {bundle
                      ? (file || t.kind) + ' · Expand group'
                      : s.members[t.owner] +
                        (file ? ' · ' + file : ' · ' + t.kind)}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      </div>
      <div className="dag-key flex">
        <span>Prerequisite</span>
        <span>Merge conflict</span>
        <span>Issue source</span>
        <div className="grow" />
        Hover to trace · Drag to pan
      </div>
    </section>
  )
}
