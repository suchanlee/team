import { Turn } from '../src/runtime.ts'
import { RPC } from '../src/rpc.ts'
import { mkdtempSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
const dir = mkdtempSync(
  resolve(process.env.TEAM_TEST_DIR || '../../work', 'control-'),
)
const handle = new Turn()
let trigger: () => void
const started = new Promise<void>((r) => (trigger = r))
const result = handle.run(
  dir,
  false,
  'Use the local shell to wait 20 seconds using sleep, then reply done. Do not use other tools.',
  undefined,
  (p) => {
    if (p.turn) trigger()
  },
)
const outcome = result.then(
  () => false,
  (e) => String(e),
)
await Promise.race([started, outcome])
assert(handle.turn)
await handle.steer('Continue waiting for the original duration.')
await new Promise((r) => setTimeout(r, 1200))
await handle.interrupt()
console.log(await outcome, handle.terminal)
assert(handle.terminal)
const rpc = new RPC(dir, true)
try {
  await rpc.ready
  const threadId = handle.thread
  const t = await rpc.call('thread/read', { threadId })
  const turns = (
    await rpc.call('thread/turns/list', {
      threadId,
      limit: 50,
      itemsView: 'full',
    })
  ).data
  console.log(
    t.thread.status,
    turns.map((x: any) => x.status),
  )
  assert.equal(
    turns.find((x: any) => x.id === handle.turn).status,
    'interrupted',
  )
} finally {
  rpc.stop()
}
