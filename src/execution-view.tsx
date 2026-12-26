import { executionLabel, levels, type Execution } from './reasoning.ts'
import type { State } from './model.ts'
import { elapsed } from './status.ts'
import { milestones } from './milestones.ts'

export function ExecutionDetails({ value }: { value?: Execution }) {
  if (!value) return null
  return (
    <details className="execution">
      <summary>{executionLabel(value)}</summary>
      {value.steps.map((step, i) => (
        <div key={i}>
          <b>
            {i ? '↳ ' : ''}
            {step.effort}
          </b>{' '}
          · {step.reason}
          {step.tokens != null && (
            <small> · {step.tokens.toLocaleString()} tokens</small>
          )}
        </div>
      ))}
      {value.children.map((c) => (
        <div key={c.id} title={c.id}>
          <b>{c.name}</b> · {c.state}
          <small>{[c.model, c.effort].filter(Boolean).join(' · ')}</small>
          <small>
            {c.events
              .map((x) => (x.action === 'interacted' ? 'follow-up' : x.action))
              .join(' → ')}
          </small>
        </div>
      ))}
    </details>
  )
}

export function EffortStats({ s }: { s: State }) {
  const tagged = s.tasks.filter(
    (t) => t.kind === 'engineer' && t.runs[0]?.execution && t.runs[0].end,
  )
  const integrations = s.tasks.filter((t) => t.kind === 'integrate')
  const checks = s.tasks
    .filter((t) => t.kind === 'check')
    .flatMap((t) => t.runs)
    .filter((r) => r.execution && r.end)
  return (
    <>
      <h4>Reasoning &amp; results</h4>
      <p>
        First engineering handoffs by starting effort. Each row shows successful
        first attempts, changes with failed integration checks and mean first
        attempt time.
      </p>
      {tagged.length === 0 && <small>Waiting for measured handoffs.</small>}
      {levels.map((level) => {
        const jobs = tagged.filter(
          (t) => t.runs[0].execution?.steps[0]?.effort === level,
        )
        if (!jobs.length) return null
        const passed = jobs.filter(
          (t) => t.runs[0].outcome === 'done' && !t.runs[0].error,
        ).length
        const failed = jobs.filter((t) =>
          integrations.some(
            (i) =>
              i.deps[0] === t.id &&
              i.runs.some(
                (r) => r.failures?.length || r.checksPassed === false,
              ),
          ),
        ).length
        const avg =
          jobs.reduce((n, t) => n + t.runs[0].end! - t.runs[0].start, 0) /
          jobs.length
        return (
          <div key={level} className="effort-line">
            <b>{level}</b>
            <span>
              {passed}/{jobs.length} passed
            </span>
            <span>{failed} flagged</span>
            <span>{elapsed(avg)}</span>
          </div>
        )
      })}
      <p>
        {checks.length} independent reviews ·{' '}
        {elapsed(checks.reduce((sum, r) => sum + r.end! - r.start, 0))} total
      </p>
      {milestones(s)
        .filter((m) => m.total && m.delivered === m.total)
        .map((m) => {
          const first = Math.min(...m.items.map((x) => x.issue.created))
          const end = Math.max(
            ...m.items.map((x) => x.job.runs.at(-1)?.end || 0),
          )
          return (
            end >= first && (
              <div key={m.id}>
                {m.title} · {elapsed(end - first)} to delivery
              </div>
            )
          )
        })}
      <small>
        Only measured runs count for effort comparisons. A failed group can flag
        several changes. Task difficulty varies by effort.
      </small>
    </>
  )
}
