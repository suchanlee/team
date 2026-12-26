import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync } from 'node:fs'
import { resolve } from 'node:path'
import { readReply, replyPrefix, ReplyStream } from '../src/stream.ts'
import { Turn } from '../src/runtime.ts'
import { Engine } from '../src/engine.ts'
import { Operator } from '../src/commands.ts'

test('only complete characters of the public reply appear at every chunk boundary', () => {
  const raw = String.raw`{"reply":"Check \"csv\" \\ \n \t \u0041 \ud83d\ude80 🚀","actions":[{"text":"private"}]}`
  const final = JSON.parse(raw).reply
  for (let i = 0; i <= raw.length; i++) {
    const s = new ReplyStream('message')
    s.start('answer')
    s.append('other', raw)
    assert.equal(s.text, '')
    s.append('answer', raw.slice(0, i))
    assert(final.startsWith(s.text))
    assert(!/[\ud800-\udbff]$/.test(s.text))
    s.append('answer', raw.slice(i))
    assert.equal(s.text, final)
  }
  assert.equal(replyPrefix(' {"reply" : "hello'), 'hello')
  assert.equal(replyPrefix('{"actions":[{"reply":"hidden"}]}'), '')
  assert.equal(replyPrefix('narration {"reply":"other"}'), '')
})

test('pending previews are isolated by message and replaced by validated replies or errors', async (ctx) => {
  const e = new Engine(mkdtempSync(resolve('../../work', 'stream-test-')))
  e.s.paused = true
  const op = new Operator(e, async () => false)
  let finish!: () => void
  let fail!: () => void
  ctx.mock.method(Turn.prototype, 'structured', function (this: Turn) {
    this.preview!.start('answer')
    return new Promise((resolve, reject) => {
      finish = () => resolve({ reply: 'hello!', actions: [] })
      fail = () => reject(Error('interrupted'))
    })
  })
  const [first, second] = [crypto.randomUUID(), crypto.randomUUID()]
  for (const key of [first, second])
    await op.apply({ key, action: 'chat', id: 'maya', value: 'status' })
  const pending = readReply(e, first, 0)
  const stream = e.chatTurns.get('maya')!.preview!
  const seq = e.s.seq
  stream.append('answer', '{"reply":"he')
  assert.deepEqual(await pending, { key: first, done: false, text: 'he' })
  stream.append('answer', 'llo","actions":[{"text":"hidden"}]}')
  assert.equal((await readReply(e, first)).text, 'hello')
  assert.equal((await readReply(e, second)).text, '')
  assert.equal(e.s.seq, seq)
  assert.equal(e.s.chats![0].reply, undefined)
  assert.equal(e.s.chats![0].actions, undefined)
  assert(!JSON.stringify(e.s).includes('hello'))
  finish()
  assert.deepEqual(await readReply(e, first, 5), {
    key: first,
    done: true,
    text: 'hello!',
  })
  assert.equal((await readReply(e, second)).text, '')
  e.chatTurns.get('maya')!.preview!.append('answer', '{"reply":"draft')
  assert.equal((await readReply(e, second)).text, 'draft')
  fail()
  assert.deepEqual(await readReply(e, second, 5), {
    key: second,
    done: true,
    text: 'Error: interrupted',
  })
  assert.equal(e.chatTurns.size, 0)
  e.db.close()
})
