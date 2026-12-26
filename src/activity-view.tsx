import { useMemo, useState, type ReactNode } from 'react'
import { MessagesSquare, Maximize2, ArrowUpRight } from 'lucide-react'
import { activity } from './activity.ts'
import { subject } from './console.tsx'
import type { State } from './model.ts'

const clock = new Intl.DateTimeFormat([], {
  hour: '2-digit',
  minute: '2-digit',
})
const day = new Intl.DateTimeFormat([], { month: 'short', day: 'numeric' })
function stamp(at: number) {
  const today = new Date().setHours(0, 0, 0, 0)
  return (at < today ? day.format(at) + ' · ' : '') + clock.format(at)
}

export function AgentFeed({
  s,
  full,
  expand,
  show,
  avatar,
  selected,
  runId,
}: {
  s: State
  full: boolean
  expand: () => void
  show: (id: string, run?: string) => void
  avatar: (id: string) => ReactNode
  selected: string
  runId: string
}) {
  const [log, setLog] = useState(false),
    [owner, filter] = useState('')
  const posts = useMemo(() => activity(s), [s])
  const items = owner ? posts.filter((p) => p.task.owner === owner) : posts
  const tasks = new Map(s.tasks.map((t) => [t.id, t]))
  const events = s.events.filter(
    (e) =>
      (!e.task || tasks.has(e.task)) &&
      (!owner || (e.task && tasks.get(e.task)?.owner === owner)),
  )
  return (
    <section className="feed" aria-label="Activity">
      <div className="feed-tools flex">
        <h3>
          <MessagesSquare />
          Activity
        </h3>
        <div className="grow" />
        <div className="mode flex">
          <button
            aria-pressed={!log}
            data-on={!log}
            onClick={() => setLog(false)}
          >
            Updates
          </button>
          <button aria-pressed={log} data-on={log} onClick={() => setLog(true)}>
            Log
          </button>
        </div>
        <select
          aria-label="Filter activity by agent"
          value={owner}
          onChange={(e) => filter(e.target.value)}
        >
          <option value="">All agents</option>
          {Object.entries(s.members).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        {!full && (
          <button
            title="Expand activity"
            aria-label="Expand activity"
            onClick={expand}
          >
            <Maximize2 />
          </button>
        )}
      </div>
      <div className="feed-body" key={owner + log + full}>
        {log
          ? events.map((e, i) => (
              <button
                className="event"
                key={i}
                title={e.text}
                disabled={!e.task}
                onClick={() => e.task && show(e.task, e.run)}
              >
                <small>{stamp(e.at)}</small>
                <span className="mono">{e.task}</span>
                <span>{e.text}</span>
              </button>
            ))
          : items.map(({ task, run, at, active, status, tone, body }) => {
              const selectedRun =
                selected === task.id &&
                (runId ? runId === run?.id : run === task.runs.at(-1))
              return (
                <button
                  key={run?.id || task.id}
                  className="post"
                  data-tone={tone}
                  data-agent={task.owner}
                  data-task={task.id}
                  data-run={run?.id}
                  data-active={active}
                  aria-pressed={selectedRun}
                  title={subject(task) + ' · Open details'}
                  onClick={() => show(task.id, run?.id)}
                >
                  {avatar(task.owner)}
                  <span className="post-content">
                    <span className="post-meta">
                      <b>{s.members[task.owner]}</b>
                      <span className="post-status">{status}</span>
                      <span className="post-topic">
                        {body && subject(task)}
                      </span>
                      <span className="mono">{task.id}</span>
                      <time title={new Date(at).toLocaleString()}>
                        {active ? 'since ' : ''}
                        {stamp(at)}
                      </time>
                      <ArrowUpRight />
                    </span>
                    <span className="post-text">{body || subject(task)}</span>
                  </span>
                </button>
              )
            })}
        {!(log ? events : items).length && (
          <p className="none">
            {owner
              ? 'No updates from this agent yet.'
              : log
                ? 'No events yet.'
                : 'Agent updates and handoffs will appear here.'}
          </p>
        )}
      </div>
    </section>
  )
}
