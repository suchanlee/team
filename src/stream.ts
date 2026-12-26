import { setTimeout as delay } from 'node:timers/promises'
import type { Engine } from './engine.ts'

// Both message schemas put reply first. Decode only complete JSON string
// escapes. Never send the action array or an unfinished surrogate to the UI.
export function replyPrefix(raw: string) {
  const match =
    /^\s*\{\s*"reply"\s*:\s*"((?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*)/.exec(
      raw,
    )
  if (!match) return ''
  return (JSON.parse('"' + match[1] + '"') as string).replace(
    /[\ud800-\udbff]$/,
    '',
  )
}

// A preview belongs to one in-memory chat turn, never to persisted history.
export class ReplyStream {
  key: string
  get text() {
    return replyPrefix(this.raw)
  }
  private item?: string
  private raw = ''
  constructor(key: string) {
    this.key = key
  }
  start(id: string) {
    this.item = id
    this.raw = ''
  }
  append(id: string, delta: string) {
    if (id !== this.item) return
    this.raw += delta
  }
}

// Hold one small request open while waiting for the next chunk. Returning
// cumulative text lets a reopened panel catch up without replaying events.
export async function readReply(e: Engine, key: string, offset?: number) {
  const until = Date.now() + 1500
  for (;;) {
    const m = e.s.chats?.findLast((x) => x.key === key)
    if (!m || m.end)
      return { key, done: true, text: m?.error || m?.reply || '' }
    const stream = e.chatTurns.get(m.member)?.preview
    const text = stream?.key === key ? stream.text : ''
    if (text.length !== offset || Date.now() >= until)
      return { key, done: false, text }
    await delay(35)
  }
}
