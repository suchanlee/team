import { Engine, answer } from '../src/engine.ts'
import { sample, project, sampleGoal, git } from '../src/git.ts'
import { add } from '../src/model.ts'
import { mkdtempSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
const root = mkdtempSync(
  resolve(process.env.TEAM_TEST_DIR || '../../work', 'live-'),
)
console.log(root)
const e = new Engine(root)
const goal =
  sampleGoal +
  (process.argv.includes('helper')
    ? ' The date engineer MUST first delegate an independent read-only check of date requirements to one helper before editing, then implement it personally.'
    : '')
const p = project(root, sample(root), 'P1')
e.s.projects.push({ ...p, id: 'P1', goal, check: '' })
add(e.s, { kind: 'lead', owner: 'lead', title: goal })
e.dispatch()
let seen = '',
  peak = 0
for (let i = 0; i < 360; i++) {
  const now = e.s.tasks
    .map(
      (t) => t.id + ' ' + t.kind + ' ' + t.stage + ' ' + t.reason.slice(0, 130),
    )
    .join(' | ')
  if (seen !== now) {
    console.log(now)
    seen = now
  }
  peak = Math.max(peak, e.active.size)
  const q = e.s.tasks.find((t) => t.decision && !t.decision.answer)
  if (q) {
    const custom = process.argv.includes('custom')
    answer(
      e.s,
      q,
      custom
        ? 'Use comma and double embedded quotes.'
        : q.decision!.options.find((x) => /comma|^,$/i.test(x)) ||
            q.decision!.options[0],
      custom,
    )
    e.save()
    e.dispatch()
  }
  if (!e.active.size) break
  await new Promise((r) => setTimeout(r, 1000))
}
for (const t of e.s.tasks)
  console.log(
    t.id,
    t.summary.slice(0, 170),
    t.runs.map((r) => [r.thread, r.changed]),
  )
const final = e.s.tasks.find((x) => x.kind === 'check')!
assert.equal(final.stage, 'Review')
assert(final.runs.at(-1)?.checksPassed && final.runs.at(-1)?.thread)
assert(final.check.includes('node --test'))
assert(peak >= 2)
assert.equal(git(p.source, 'status', '--porcelain'), '')
assert(e.s.tasks.some((x) => x.decision?.answer))
if (process.argv.includes('helper'))
  assert(e.s.tasks.some((x) => x.kind === 'helper' && x.stage === 'Done'))
console.log('PASSED', peak, final.hash, final.summary)
e.db.close()
