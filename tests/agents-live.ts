import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Engine } from '../src/engine.ts'
import { add, task, dashboard } from '../src/model.ts'
import { git, project, sample } from '../src/git.ts'
import { model } from '../src/reasoning.ts'

const root = mkdtempSync(resolve('../../work', 'native-team-'))
console.log(root)
const e = new Engine(root)
const repo = project(root, sample(root), 'P1')
e.s.projects.push({
  ...repo,
  id: 'P1',
  goal: 'Implement comma CSV with quoting and ISO date extraction. Preserve the tests. No unrelated changes.',
  check: 'node --test',
})
add(e.s, {
  kind: 'lead',
  owner: 'lead',
  stage: 'Done',
  title: 'Export strings',
})
const csv = add(e.s, {
  owner: 'maya',
  kind: 'engineer',
  title: 'Implement CSV escaping in csv.js',
  files: ['csv.js'],
  check:
    'Support double quotes and comma cells. Run node --test --test-name-pattern=csv.',
})
csv.input.push(
  'This is an explicit real subagent lifecycle test. First return action escalate with a brief reason before doing any work, only if at medium. At high use spawn_agent immediately for a low reasoning read-only helper named csv_contract to inspect the CSV test. While it works implement CSV yourself. Wait for its result, then give that same helper a followup_task to read your solution and check comma handling. Wait again and incorporate feedback before returning. No other jobs, no test edits, no action delegate. Report actual results.',
)
const date = add(e.s, {
  owner: 'zoe',
  kind: 'engineer',
  title: 'Implement ISO date extraction in date.js',
  files: ['date.js'],
  check: 'Run node --test --test-name-pattern=dates.',
})
date.input.push(
  'Use spawn_agent for a read-only helper named date_contract to check the date test with low reasoning. Implement the function while it works. Wait for the helper and review its findings. No test edits, no action delegate.',
)
e.dispatch()
let last = ''
const until = Date.now() + 360000
while (e.active.size) {
  if (Date.now() > until) {
    await Promise.all([...e.active.values()].map((t) => t.interrupt()))
    throw Error('Isolated lifecycle test timed out')
  }
  const summary = e.s.tasks.map((t) => {
    const x = t.runs.at(-1)?.execution
    return [
      t.id,
      t.stage,
      x?.effort,
      x?.children.map((c) => [c.name, c.state, c.events.map((z) => z.action)]),
    ]
  })
  if (last !== JSON.stringify(summary))
    console.log((last = JSON.stringify(summary)))
  await delay(300)
}
for (const t of e.s.tasks)
  console.log(t.id, t.stage, t.reason.slice(0, 100), t.summary.slice(0, 145))
writeFileSync(
  resolve(root, 'replay.json'),
  JSON.stringify(dashboard(e.s).state),
)
for (const t of [csv, date]) {
  const r = task(e.s, t.id).runs[0]
  const x = r.execution!
  assert.equal(x.model, model)
  assert.equal(t.stage, 'Done')
  assert(
    x.children.some(
      (c) =>
        c.state === 'completed' &&
        c.model &&
        c.effort &&
        c.events.at(-1)?.action === 'released',
    ),
  )
  assert.deepEqual(r.changed, t.files)
}
const main = task(e.s, csv.id).runs[0].execution!
assert.deepEqual(
  main.steps.map((t) => t.effort),
  ['medium', 'high'],
)
assert(
  main.children.some(
    (c) =>
      c.events.some((v) => v.action === 'interacted') &&
      c.events.filter((v) => v.action === 'completed').length >= 2,
  ),
)
const final = e.s.tasks.find((t) => t.kind === 'check')!
assert.equal(final.stage, 'Review')
assert(final.runs.at(-1)?.checksPassed)
assert.equal(final.runs.at(-1)?.execution?.effort, 'xhigh')
assert.equal(git(repo.source, 'status', '--porcelain'), '')
console.log('Native lifecycle, escalation and independent review passed')
e.db.close()
