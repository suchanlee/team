import { useState, useEffect } from 'react'
import { Activity, ChevronRight } from 'lucide-react'
import { current, type State, type Task } from './model.ts'
import { overview, availability } from './status.ts'
export function Overview({
  state,
  show,
  connected,
}: {
  state: State
  show: (id: string) => void
  connected: boolean
}) {
  const [now, clock] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => clock(Date.now()), 5000)
    return () => clearInterval(timer)
  }, [])
  const view = overview(state, now)
  const { target } = view
  const list = current(state)
  const assignments = list.filter((t) => t.kind === 'engineer')
  const completed = assignments.filter((t) => t.stage === 'Done').length
  const capacity = availability(state)
  const merges = list.filter((t) => t.kind === 'integrate')
  const policy = state.projects.at(-1)?.management?.pipeline
  const batches = merges.filter(
    (t) => t.stage === 'Running' && t.runs.at(-1)?.cohort?.[0] === t.id,
  )
  const merging = batches.filter((t) => t.runs.at(-1)?.phase === 'merge')
  const conflicts = merging.filter((t) => t.reason.startsWith('Resolving'))
  const repairs = batches.filter((t) => t.runs.at(-1)?.phase === 'repair')
  const checking = batches
    .filter((t) => ['verify', 'publish'].includes(t.runs.at(-1)?.phase || ''))
    .concat(list.filter((t) => t.kind === 'check' && t.stage === 'Running'))
  const engineering = list.filter(
    (t) => ['engineer', 'helper'].includes(t.kind) && t.stage === 'Running',
  )
  const pending = merges.filter((t) => t.stage === 'Ready')
  const stream = (name: string, description: string, t?: Task) => (
    <button disabled={!t} onClick={() => t && show(t.id)}>
      <b>{name}</b> {description}
    </button>
  )
  const stats = assignments.length
    ? completed +
      ' / ' +
      assignments.length +
      (merges.length
        ? ' implemented · ' +
          merges.filter((t) => t.stage === 'Done').length +
          '/' +
          merges.length +
          ' merged'
        : ' issues done')
    : ''
  const alert = !connected || view.attention
  return (
    <section
      className={'overview' + (alert ? ' caution' : '')}
      aria-label="Team status"
    >
      <div className="stripline">
        <div className="headline">
          <div className="flex">
            <b className="signal">
              <Activity />
              {connected ? view.label : 'Offline'}
            </b>
            <small>{stats}</small>
          </div>
          <div className="story" role="status">
            {connected
              ? view.body
              : 'Connection lost. Showing the last known state.'}
          </div>
        </div>
        <div className="next">
          <small>Up next</small>
          {connected ? view.next : 'Reconnecting to the local service…'}
        </div>
        {target && (
          <button onClick={() => show(target.id)}>
            {target.stage === 'Review' ? 'Review' : target.id + ' details'}{' '}
            <ChevronRight />
          </button>
        )}
      </div>
      {connected && policy && (
        <div className="streams" aria-label="Parallel work">
          {stream(
            'Engineering',
            engineering.length + ' active',
            engineering[0],
          )}
          {stream(
            'Integration',
            merging.length +
              (merging.length === 1 ? ' group · ' : ' groups · ') +
              conflicts.length +
              (conflicts.length === 1 ? ' conflict · ' : ' conflicts · ') +
              pending.length +
              ' queued',
            conflicts[0] || merging[0] || pending[0],
          )}
          {stream(
            'Verification',
            checking.length + ' checking · ' + repairs.length + ' repairing',
            repairs[0] || checking[0],
          )}
          <span>
            {state.members.lead} · {policy.width || 'auto'} per group ·{' '}
            {policy.verification === 'full' ? 'full checks' : 'targeted → full'}
          </span>
        </div>
      )}
      {connected && capacity && <div className="capacity">{capacity}</div>}
    </section>
  )
}
