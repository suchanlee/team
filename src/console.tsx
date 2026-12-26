import { executionLabel } from './reasoning.ts'
import { MilestoneView } from './milestone-view.tsx'
import { useEffect, useState } from 'react'
import { ArrowUpRight, ChevronRight, Radio, Search } from 'lucide-react'
import {
  comparePriority,
  rank,
  priorities,
  type Task,
  type State,
  type Run,
} from './model.ts'
import { handoff, progress } from './activity.ts'
import { detail, elapsed, waitReason } from './status.ts'

export const briefLine = (s: string, n = 118) => {
  const text = s.replace(/\s+/g, ' ').replace(/[*`]/g, '').trim()
  const line = text.split(/(?<=[.!?])\s/)[0]
  return line.length > n
    ? line.slice(0, n - 1).replace(/\s+\S*$/, '') + '…'
    : line
}
function report(t: Task, r = t.runs.at(-1)) {
  if (!r) return t.summary || t.check || t.title
  if (r.error) return r.blocker || r.error
  if (r.end) return handoff(t, r) || r.messages.at(-1) || t.check
  return (
    progress(r) ||
    r.messages.findLast(
      (m) =>
        !/^(Passed |Exit |Changed |Started thread|Resumed thread|Checks passed|Checks failed)/.test(
          m,
        ),
    ) ||
    t.check
  )
}
export function subject(t: Task) {
  return t.kind === 'lead'
    ? 'Plan objective'
    : t.title.replace(/^Repair \d+ · /, '')
}
export function priorityPicker(t: Task, change: (p: string) => void) {
  return (
    <select
      aria-label={'Priority for ' + t.id}
      className={'prio ' + rank(t)}
      value={rank(t)}
      onChange={(e) => change(e.target.value)}
    >
      {priorities.map((p) => (
        <option key={p}>{p}</option>
      ))}
    </select>
  )
}
export function Queue({
  roadmap,
  s,
  show,
  priority,
  selected,
}: {
  s: State
  show: (id: string) => void
  priority: (id: string, p: string) => void
  selected: string
  roadmap?: boolean
}) {
  const [filter, setFilter] = useState('All'),
    [query, search] = useState('')
  const [allBatches, expandBatches] = useState(false)
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 5000)
    return () => clearInterval(timer)
  }, [])
  const manager = s.projects.at(-1)?.management
  const running = s.tasks.filter((t) => {
    const batch = t.runs.at(-1)?.cohort
    return t.stage === 'Running' && (!batch || batch[0] === t.id)
  })
  const waits = (t: Task) =>
    t.deps.filter((id) =>
      s.tasks.some((x) => x.id === id && x.stage !== 'Done'),
    )
  const pending = s.tasks.filter((t) => t.stage !== 'Done')
  const views: Record<string, Task[]> = {
    All: s.tasks,
    Open: pending,
    Queued: s.tasks.filter((t) => t.stage === 'Ready' || t.pending),
    Done: s.tasks.filter((t) => t.stage === 'Done'),
    ...(s.archive?.length ? { Dismissed: s.archive } : {}),
  }
  const items = (views[filter] || views.All).filter((t) =>
    [t.id, t.title, s.members[t.owner], rank(t), t.stage, ...t.files]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  )
  const group = (t: Task) =>
    t.stage === 'Done'
      ? 2
      : t.stage === 'Running' || t.stage === 'Review' || t.stage === 'Stopped'
        ? 0
        : 1
  items.sort(
    (a, b) =>
      group(a) - group(b) ||
      (a.stage === 'Done' ? b.created - a.created : comparePriority(a, b)),
  )
  const agents = Object.keys(s.members).sort(
    (a, b) =>
      Number(running.some((t) => t.owner === b)) -
      Number(running.some((t) => t.owner === a)),
  )
  return (
    <div className="workspace">
      {roadmap ? (
        <MilestoneView s={s} show={show} />
      ) : (
        <section className="ledger">
          <div className="filters flex">
            {Object.entries(views).map(([name, tasks]) => (
              <button
                key={name}
                data-on={filter === name}
                onClick={() => setFilter(name)}
              >
                {name} <span>{tasks.length}</span>
              </button>
            ))}
            <label className="search">
              <Search />
              <input
                type="search"
                placeholder="Filter issues"
                aria-label="Filter issues"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            </label>
          </div>
          <div className="rows" key={filter}>
            <div className="qrow qhead">
              <span>PRI</span>
              <span>ID</span>
              <span>State</span>
              <span>Issue</span>
              <span>Owner</span>
              <span />
            </div>
            {items.map((t) => {
              const deps = waits(t)
              const wait = deps[0]
              const status = t.dismissed
                ? 'Dismissed'
                : t.pending
                  ? 'Queued'
                  : wait
                    ? 'After ' + wait
                    : t.stage === 'Ready'
                      ? 'Queued'
                      : t.stage
              const extra = t.dismissed
                ? t.reason
                : t.stage === 'Running'
                  ? detail(t)
                  : t.stage === 'Stopped' || t.stage === 'Waiting'
                    ? waitReason(s, t)
                    : ''
              return (
                <div
                  key={t.id}
                  className={'qrow ' + (selected === t.id ? 'chosen' : '')}
                  data-id={t.id}
                >
                  {t.stage === 'Ready' || t.pending ? (
                    priorityPicker(t, (p) => priority(t.id, p))
                  ) : (
                    <span className={'prio ' + rank(t)}>{rank(t)}</span>
                  )}
                  <button
                    className="rowOpen"
                    title={t.title}
                    onClick={() => show(t.id)}
                  >
                    <span className="qid">{t.id}</span>
                    <span className={'qstage ' + t.stage}>
                      <i className={t.stage} />
                      {status}
                    </span>
                    <span className="subject">
                      {subject(t)}
                      {extra && extra !== t.title && (
                        <small>{briefLine(extra)}</small>
                      )}
                    </span>
                    <span className="qowner">{s.members[t.owner]}</span>
                    <ChevronRight />
                  </button>
                </div>
              )
            })}
            {!items.length && (
              <p className="none">
                {query
                  ? 'No matching issues.'
                  : filter === 'Queued'
                    ? 'Queue clear.'
                    : 'No issues here.'}
              </p>
            )}
          </div>
        </section>
      )}
      <section className="agents">
        <h3>
          <Radio /> Agents <small>{running.length} active</small>
        </h3>
        {agents.map((owner) => {
          const jobs = s.tasks.filter((t) => t.owner === owner)
          const work = running.filter((t) => t.owner === owner)
          const batches = work.filter((t) => t.runs.at(-1)?.cohort)
          const active = allBatches
            ? work
            : work.filter((t) => !t.runs.at(-1)?.cohort || t === batches[0])
          const last = jobs
            .filter((t) => t.stage === 'Done')
            .sort(
              (a, b) =>
                (b.runs.at(-1)?.end || b.created) -
                (a.runs.at(-1)?.end || a.created),
            )[0]
          const current = active.length
            ? active
            : [
                jobs.find(
                  (t) =>
                    t.stage === 'Stopped' ||
                    t.stage === 'Review' ||
                    (t.decision && !t.decision.answer),
                ) ||
                  jobs.find((t) => t.stage === 'Ready') ||
                  jobs.find((t) => t.stage === 'Waiting') ||
                  last,
              ]
          return (
            <div key={owner}>
              {owner === 'lead' && manager?.busy && manager.execution && (
                <button className="batch-fold" onClick={() => show('lead')}>
                  {s.members.lead} · {executionLabel(manager.execution)}
                </button>
              )}
              {batches.length > 1 && (
                <button
                  className="batch-fold"
                  aria-expanded={allBatches}
                  onClick={() => expandBatches(!allBatches)}
                >
                  {s.members[owner]} · {batches.length} groups{' '}
                  <small>{allBatches ? 'Collapse' : 'Show all'}</small>
                </button>
              )}
              {current.map((t, i) => {
                const r = t?.runs.at(-1)
                const update = r?.activityAt || r?.start
                const working = t?.stage === 'Running'
                return (
                  <button
                    className={'agent ' + (working ? 'working' : '')}
                    key={owner + i}
                    onClick={() => show(t?.id || owner)}
                  >
                    <span className="flex">
                      <i className={t?.stage === 'Done' ? '' : t?.stage} />
                      <b>
                        {s.members[owner]}
                        {working &&
                        r?.cohort &&
                        r.specialists?.at(-1) &&
                        !r.specialists.at(-1)?.summary
                          ? ' / ' + s.members[r.specialists.at(-1)!.owner]
                          : ''}
                      </b>
                      <span className="qid">{t?.id}</span>
                      <small>
                        {working && update
                          ? elapsed(now - update) + ' ago'
                          : t?.stage === 'Done' || !t
                            ? 'Idle'
                            : t.stage}
                      </small>
                      <ArrowUpRight />
                    </span>
                    {t && (
                      <span className="focus">
                        {t.stage === 'Done' ? 'Last · ' : ''}
                        {working && r?.cohort
                          ? 'Batch · ' + r.cohort.join(' ')
                          : subject(t)}
                      </span>
                    )}
                    {t && working && (
                      <>
                        {r?.execution &&
                          (!r.cohort || !r.specialists?.at(-1)?.summary) && (
                            <small className="agent-model">
                              {executionLabel(r.execution)}
                            </small>
                          )}
                        <span className="op">{briefLine(detail(t), 88)}</span>
                        {(!r?.cohort || r.report) &&
                          report(t) !== detail(t) &&
                          !report(t).startsWith(detail(t)) && (
                            <span className="note">
                              {briefLine(report(t), 148)}
                            </span>
                          )}
                      </>
                    )}
                    {t && !working && t.stage !== 'Done' && (
                      <span className="note">
                        {briefLine(waitReason(s, t) || t.check)}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          )
        })}
      </section>
    </div>
  )
}
export function Digest({ t, r, s }: { t: Task; r?: Run; s: State }) {
  const latest = r === t.runs.at(-1)
  const summary = report(t, r)
  const checks =
    r?.results?.split('\n').filter((line) => /^(PASS|FAIL) ·/.test(line)) || []
  const source = t.reportedBy
    ? s.tasks.find((x) => x.id === t.reportedBy)
    : null
  const predecessor =
    t.stage === 'Ready' &&
    s.tasks.find((x) => t.deps.includes(x.id) && x.stage !== 'Done')
  const next = predecessor
    ? 'Waiting on ' +
      predecessor.id +
      ' · ' +
      s.members[predecessor.owner] +
      ' · ' +
      predecessor.title
    : t.stage === 'Review'
      ? 'Review the evidence and accept when satisfied.'
      : t.stage === 'Ready'
        ? 'Awaiting dispatch.'
        : t.stage === 'Running'
          ? detail(t)
          : waitReason(s, t)
  return (
    <div className="digest">
      <div className="flex">
        <span className={'prio ' + rank(t)}>{rank(t)}</span>
        <i className={t.stage} />
        {latest ? t.stage : 'Turn ' + (t.runs.indexOf(r!) + 1)} · {t.kind}{' '}
        {r?.hash && <code>{r.hash.slice(0, 8)}</code>}
      </div>
      <h2>{subject(t)}</h2>
      {source && (
        <small>
          Reported by {s.members[source.owner]} · {source.id}
        </small>
      )}
      {summary && (
        <div className="datum">
          <b>
            {r?.error
              ? 'Blocker'
              : r?.end
                ? 'Outcome'
                : t.stage === 'Running'
                  ? 'Update'
                  : 'Goal'}
          </b>
          <span>{briefLine(summary, 195)}</span>
        </div>
      )}
      {latest && next && next !== summary && (
        <div className="datum">
          <b>
            {t.stage === 'Running'
              ? 'Now'
              : t.stage === 'Review'
                ? 'Next'
                : 'Status'}
          </b>
          <span>{briefLine(next, 140)}</span>
        </div>
      )}
      {(r?.changed?.length || t.files.length) > 0 && (
        <div className="datum">
          <b>{r?.changed?.length ? 'Changed' : 'Scope'}</b>
          <span>
            {(r?.changed?.length ? r.changed : t.files).slice(0, 4).join(', ')}
          </span>
        </div>
      )}
      {checks.length > 0 && (
        <div className="datum">
          <b>Checks</b>
          <span>
            {checks.filter((c) => c.startsWith('PASS')).length}/{checks.length}{' '}
            passed {checks.find((c) => c.startsWith('FAIL'))?.slice(4, 90)}
          </span>
        </div>
      )}
      {r && (
        <small>
          {r.end
            ? elapsed(r.end - r.start) + ' elapsed'
            : 'Started ' + new Date(r.start).toLocaleTimeString()}{' '}
          · {r.messages.length} updates
        </small>
      )}
    </div>
  )
}
