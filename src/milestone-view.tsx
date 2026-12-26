import { useState } from 'react'
import { ChevronRight, Flag } from 'lucide-react'
import type { State, Task } from './model.ts'
import { milestones } from './milestones.ts'

const label = (t: Task) =>
  t.title.replace(/^Repair \d+ · /, '').split(/(?<=[.!?])\s/)[0]
export function MilestoneView({
  s,
  show,
}: {
  s: State
  show: (id: string) => void
}) {
  const plan = milestones(s)
  const [selected, select] = useState('')
  const [history, past] = useState(false)
  const complete = plan.filter((m) => m.status === 'Delivered').length
  const check = s.tasks.find((t) => t.kind === 'check')
  return (
    <section className="ledger roadmap" aria-label="Milestone progress">
      <div className="ms-top">
        <Flag />
        <strong>
          {complete} / {plan.length} milestones delivered
        </strong>
        <span>Known issues delivered</span>
      </div>
      <div className="rows">
        {plan.map((m) => {
          const expanded = selected === m.id
          const open = m.items
            .filter((x) => !x.delivered)
            .sort(
              (a, b) =>
                Number(b.blocked) - Number(a.blocked) ||
                Number(b.active) - Number(a.active) ||
                a.issue.created - b.issue.created,
            )
          const done = m.items
            .filter((x) => x.delivered)
            .sort(
              (a, b) =>
                (b.job.runs.at(-1)?.end || b.job.created) -
                (a.job.runs.at(-1)?.end || a.job.created),
            )
          const audit = s.tasks.find(
            (t) =>
              t.kind === 'audit' &&
              t.stage === 'Running' &&
              m.items.some((x) => x.issue.id === t.area),
          )
          const focus = open[0] || done[0]
          const percent = m.total
            ? Math.floor((100 * m.delivered) / m.total)
            : 0
          const detail = focus
            ? (focus.delivered
                ? 'Latest'
                : focus.blocked
                  ? 'Blocked'
                  : focus.active
                    ? 'Active'
                    : 'Next') +
              ' · ' +
              label(focus.issue)
            : m.summary || 'No issues scheduled'
          return (
            <div className="ms-unit" key={m.id} data-state={m.status}>
              <button
                className="ms-line"
                aria-expanded={expanded}
                onClick={() => {
                  select(expanded ? '' : m.id)
                  past(false)
                }}
              >
                <ChevronRight />
                <span className="ms-id">
                  {m.id === 'unassigned' ? '—' : m.id}
                </span>
                <strong>{m.title}</strong>
                <span className="ms-state">{m.status}</span>
                <span className="ms-meter">
                  <span
                    className="ms-track"
                    role="progressbar"
                    aria-label={m.title}
                    aria-valuenow={percent}
                    aria-valuetext={
                      m.delivered + ' of ' + m.total + ' issues delivered'
                    }
                  >
                    <i style={{ width: percent + '%' }} />
                  </span>
                  <b>{percent}%</b>
                </span>
                <span className="ms-count">
                  {m.delivered} / {m.total}
                </span>
                {m.summary && <span className="ms-summary">{m.summary}</span>}
                {(!m.summary || !focus?.delivered) && (
                  <span className="ms-detail" title={detail}>
                    {detail}
                  </span>
                )}
                <span className="ms-load">
                  {[
                    audit && 'Coverage review',
                    m.blocked && m.blocked + ' blocked',
                    m.active && m.active + ' active',
                    m.total - m.delivered - m.blocked - m.active > 0 &&
                      m.total - m.delivered - m.blocked - m.active + ' waiting',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </button>
              {expanded && (
                <div className="ms-panel">
                  {audit && (
                    <button onClick={() => show(audit.id)}>
                      Coverage review · {s.members[audit.owner]} · {audit.id}
                    </button>
                  )}
                  <div className="flex">
                    <button data-on={!history} onClick={() => past(false)}>
                      Open work {open.length}
                    </button>
                    <button data-on={history} onClick={() => past(true)}>
                      Delivered {done.length}
                    </button>
                  </div>
                  {!history && !open.length && (
                    <small>All known issues delivered.</small>
                  )}
                  {(history ? done : open).map(
                    ({ issue, job, blocked, delivered }) => (
                      <div key={issue.id} className="ms-task">
                        <button onClick={() => show(issue.id)}>
                          <span>{issue.id}</span>
                          {label(issue)}
                        </button>
                        <button onClick={() => show(job.id)}>
                          {s.members[job.owner]} ·{' '}
                          {delivered
                            ? 'Delivered'
                            : blocked
                              ? 'Blocked'
                              : job.kind === 'integrate'
                                ? 'Integration ' + job.id
                                : job.stage}
                        </button>
                      </div>
                    ),
                  )}
                </div>
              )}
            </div>
          )
        })}
        {!plan.length && (
          <p className="none">{s.members.lead} is planning the milestones.</p>
        )}
        {check && (
          <button className="ms-gate" onClick={() => show(check.id)}>
            Independent verification{' '}
            <span>
              {check.stage === 'Review' ? 'Ready for review' : check.stage} ·{' '}
              {check.id}
            </span>
            <ChevronRight />
          </button>
        )}
      </div>
    </section>
  )
}
