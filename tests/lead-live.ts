import { mkdtempSync } from 'node:fs'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { Engine } from '../src/engine.ts'
import { Operator } from '../src/commands.ts'
import { assignMilestones, milestones } from '../src/milestones.ts'
import { add, dashboard } from '../src/model.ts'
import { project, sample, git } from '../src/git.ts'
const root = mkdtempSync(resolve('../../work', 'lead-live-'))
console.log(root)
const e = new Engine(root)
const op = new Operator(e, async () => {
  throw Error('Unexpected approval')
})
const data = project(root, sample(root), 'P1')
git(data.repo, 'update-ref', 'refs/heads/team-integration', data.rev)
e.s.projects.push({
  ...data,
  id: 'P1',
  management: {},
  integration: data.rev,
  goal: 'Read-only CSV investigation. Report what the CSV stub currently returns, no changes. Team convention for report labels is to use the task ID. Do not change any code.',
  check: 'node --check csv.js',
})
add(e.s, {
  kind: 'lead',
  stage: 'Done',
  owner: 'lead',
  title: 'Plan CSV investigation',
  summary: 'Read only, no edits.',
})
async function wait(fn: () => unknown) {
  const start = Date.now()
  while (!fn()) {
    if (Date.now() - start > 180000) throw Error('timeout')
    await delay(200)
  }
}
async function chat(value: string) {
  const key = crypto.randomUUID()
  await op.apply({ action: 'chat', key, project: 'P1', id: 'lead', value })
  const message = () => e.s.chats!.find((m) => m.key === key)!
  await wait(() => message()?.end)
  const m = message()
  console.log('IRIS', m.reply?.slice(0, 440), m.error)
  assert(!m.error && m.thread)
  return m
}
let last = ''
const watch = setInterval(() => {
  e.watch()
  const next = JSON.stringify([
    e.s.tasks.map((t) => [t.id, t.stage, t.owner, t.gen]),
    e.s.projects[0].management?.summary?.slice(0, 140),
    e.s.projects[0].management?.error,
  ])
  if (next !== last) console.log((last = next))
}, 3000)
try {
  if (process.argv.includes('--dismiss')) {
    const shipped = add(e.s, {
      kind: 'engineer',
      owner: 'maya',
      stage: 'Done',
      title: 'Inspect CSV implementation',
      summary: 'The function returns an empty string.',
    })
    const held = add(e.s, {
      kind: 'engineer',
      owner: 'kai',
      stage: 'Stopped',
      title: 'Review CSV implementation again',
      origin: 'finding',
      hold: 'Duplicate of E2',
      reason: 'Held by lead',
      runs: [
        {
          gen: 0,
          id: 'held',
          messages: ['preserved'],
          start: 1,
          end: 2,
          outcome: 'held',
        },
      ],
    })
    add(e.s, {
      kind: 'check',
      owner: 'zoe',
      stage: 'Review',
      deps: [shipped.id],
      title: 'Independent review',
    })
    assignMilestones(e.s)
    const before = structuredClone(held.runs)
    const reply = await chat(
      'Dismiss E3 as a duplicate of E2 now. Preserve its history. Rename milestone M1 to Understand CSV behavior. No more work.',
    )
    assert.equal(held.stage, 'Dismissed')
    assert.deepEqual(held.runs, before)
    assert.equal(dashboard(e.s).state?.archive[0]?.id, held.id)
    assert.equal(milestones(e.s)[0].title, 'Understand CSV behavior')
    assert.equal(milestones(e.s)[0].total, 1)
    assert.match(reply.reply!, /Dismissed E3/)
    console.log('LIVE DISMISS PASS')
  } else {
    const first = await chat(
      'Assign Maya one read-only task immediately to inspect csv.js and report what the exported function returns. In the task tell her to run sleep 35 before reporting so I can steer her live. No edits.',
    )
    const target = () => e.s.tasks.find((t) => t.kind === 'engineer')!
    await wait(() => target() && e.active.get(target().id)?.turn)
    if (process.argv.includes('--reassign')) {
      const initial = target().runs[0]
      const answer = await chat(
        'Reassign ' +
          target().id +
          ' from Maya to Zoe now. Interrupt the current turn and restart that same assignment on Zoe, with instructions to skip the delay and give the result immediately. Keep it read-only. Do not create another task.',
      )
      console.log('REASSIGN', answer.reply)
      await wait(
        () => target().stage === 'Done' || target().stage === 'Stopped',
      )
      const job = target()
      console.log(
        'TURN HISTORY',
        job.owner,
        job.runs.map((r) => [r.outcome, r.start, r.end]),
        job.summary,
      )
      assert.equal(job.owner, 'zoe')
      assert.equal(job.runs.length, 2)
      assert.equal(job.runs[0].outcome, 'held')
      assert(initial.end && initial.end <= job.runs[1].start)
      assert.equal(job.stage, 'Done')
      assert.equal(e.s.tasks.filter((t) => t.kind === 'engineer').length, 1)

      console.log('LIVE REASSIGN PASS')
    } else {
      const follow = await chat(
        'Steer Maya on ' +
          target().id +
          ' right now. Include the exact label HARBOR-915 in her final task summary.',
      )
      assert.equal(first.thread, follow.thread)
      assert.match(follow.reply!, /Sent to live turn/)
      await wait(() => target().stage === 'Done')
      assert.match(target().summary, /HARBOR-915/)
      console.log('LIVE STEER PASS', target().summary.slice(0, 240))
    }
    await wait(
      () =>
        e.s.tasks.some((t) => t.kind === 'check' && t.stage === 'Review') &&
        !e.chatTurns.size,
    )
    const check = e.s.tasks.find((t) => t.kind === 'check')!
    const job = add(e.s, {
      owner: 'kai',
      kind: 'engineer',
      title:
        'Verify the exact export module at csv-adapter.js or the replacement path explicitly supplied by the lead in instructions',
      check:
        'Inspect only the exact named file, no edits. If instructions is empty, test whether csv-adapter.js exists. If absent you MUST return action blocked immediately and request a corrected path from the lead. Do not guess a substitute from peer work. If the lead supplies a replacement in instructions, inspect that file instead and report its behavior.',
      parent: check.id,
      repairBase: check.hash,
      permit: 0,
    })
    check.stage = 'Waiting'
    e.save()
    e.dispatch()
    await wait(() => e.s.tasks.find((t) => t.id === job.id)?.stage === 'Done')
    const result = e.s.tasks.find((t) => t.id === job.id)!
    console.log(
      'BLOCKER',
      result.runs.map((r) => r.outcome),
      result.input,
      result.summary.slice(0, 240),
    )
    assert.equal(result.runs[0].outcome, 'blocked')
    assert.equal(result.runs.at(-1)?.outcome, 'done')
    assert(
      result.input.some((x) => x.includes('csv.js')) && !e.s.commands.length,
    )
    await wait(
      () =>
        e.s.tasks.some((t) => t.kind === 'check' && t.stage === 'Review') &&
        !e.chatTurns.size,
    )
    assert.equal(e.s.projects[0].management?.thread, first.thread)
    assert.equal(git(data.source, 'status', '--porcelain'), '')
    console.log('LIVE AUTONOMOUS RECOVERY PASS')
  }
} finally {
  clearInterval(watch)
}
