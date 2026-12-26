import type { Engine } from './engine.ts'
import { current, record, subtree, type Task } from './model.ts'

// Dismissal retires a request. It never publishes a draft or satisfies a
// consumer's dependency on an implementation that will no longer arrive.
export function dismiss(
  e: Engine,
  t: Task,
  reason: string,
  automatic: boolean,
  unchanged: (other: Task) => boolean,
) {
  const s = e.s,
    list = current(s)
  if (
    !reason.trim() ||
    !list.includes(t) ||
    t.stage === 'Done' ||
    ['lead', 'check'].includes(t.kind)
  )
    throw Error('Choose an open queue item and give a reason')
  const retiring = subtree(s, t).filter((x) => x.stage !== 'Done')
  for (const x of retiring) {
    if (!unchanged(x) || x.interrupt)
      throw Error('Changed during dismissal · ' + x.id)
    if (automatic && (x.operatorHold || (x.decision && !x.decision.answer)))
      throw Error('Operator instruction required · ' + x.id)
  }
  const ids = new Set(retiring.map((x) => x.id))
  const missing = new Set(ids)
  for (const x of retiring)
    if (x.kind === 'integrate' && x.deps[0]) missing.add(x.deps[0])
  for (const x of list) {
    if (ids.has(x.id) || x.stage === 'Done') continue
    if (x.batch) x.batch = x.batch.filter((id) => !ids.has(id))
    const lost = x.deps.filter((id) => missing.has(id))
    if (!lost.length) continue
    x.deps = x.deps.filter((id) => !missing.has(id))
    if (x.kind === 'check') continue
    x.permit = undefined
    x.hold ||= 'Replan after dismissal of ' + lost.join(', ')
    x.input.push(x.hold + ' · ' + reason)
    record(s, x.hold, x)
  }
  for (const x of retiring) {
    const note = x === t ? reason : 'Parent ' + t.id + ' dismissed · ' + reason
    x.dismissed = {
      at: Date.now(),
      reason: note,
      by: 'lead',
      requested: !automatic,
    }
    x.gen++
    x.stage = 'Dismissed'
    x.pending = false
    x.hold = undefined
    x.permit = undefined
    x.reason = note
    record(s, s.members.lead + ' dismissed ' + x.id + ' · ' + note, x)
    void e.active.get(x.id)?.interrupt()
    void e.consultations.get(x.id)?.interrupt()
  }
  return (
    'Dismissed ' + [...ids].join(', ') + ' · ' + reason + ' · history retained'
  )
}
