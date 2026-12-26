import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { resolve } from 'node:path'
import { Engine, enqueue } from '../src/engine.ts'
import { add } from '../src/model.ts'
import { Operator } from '../src/commands.ts'
import { syncProject, resetPages } from '../src/context.ts'
import type { Reader } from '../src/space.ts'
import { Turn } from '../src/runtime.ts'

function project() {
  const e = new Engine(mkdtempSync(resolve('../../work', 'spaces-')))
  e.s.paused = true
  e.s.projects.push({
    id: 'P1',
    repo: e.root,
    source: '/app/pilot',
    rev: '1',
    goal: 'Review CSV',
    check: 'node --test',
    management: {},
    space: {},
  })
  add(e.s, {
    kind: 'engineer',
    owner: 'maya',
    title: 'Write CSV',
    stage: 'Done',
    summary: 'Checked quoting',
  })
  return e
}

function fake() {
  const space = {
    id: 'space1',
    root_page_id: 'root',
    name: 'Engineering Team · pilot · P1',
  }
  const pages = new Map<
    string,
    {
      seq: number
      blocks: { kind: string; id: string; hash: string; markdown: string }[]
    }
  >()
  pages.set('root', { seq: 0, blocks: [] })
  const state = { created: 0, writes: 0, shared: false, loseReply: false }
  const block = (markdown: string) => ({
    kind: 'markdown',
    id: crypto.randomUUID(),
    hash: crypto.randomUUID(),
    markdown,
  })
  const call: Reader = async (op, args) => {
    if (op === 'create_space') {
      state.created++
      assert.equal(args.name, space.name)
      if (state.loseReply) throw Error('lost response')
      return space
    }
    if (op === 'list_spaces') return { items: [space], next_cursor: null }
    if (op === 'create_page') {
      assert.equal(args.space_id, space.id)
      const id = args.idempotency_key
      if (!pages.has(id))
        pages.set(id, { seq: 0, blocks: [block(args.initial_blocks[0])] })
      return { metadata: { page_id: id } }
    }
    const p = pages.get(args.page_id)!
    if (op === 'get_page_sharing')
      return {
        shares: state.shared ? [{}] : [],
        inherited_access: { complete: true, sources: [] },
        inherited_workspace_link_access: { complete: true, sources: [] },
      }
    if (op === 'read_page')
      return {
        metadata: {
          title: args.page_id,
          access: { can_read: true, can_write: true },
          drive_scope: 'space',
          drive_space_id: space.id,
          current_sequence: p.seq,
        },
        content: { page_id: args.page_id, blocks: structuredClone(p.blocks) },
      }
    assert.equal(op, 'edit_page')
    assert.equal(args.base_sequence, p.seq)
    for (const a of args.operations) {
      if (a.op === 'replace_block_markdown') {
        const existing = p.blocks.find((b) => b.id === a.block_id)!
        assert.equal(a.expected_hash, existing.hash)
        Object.assign(existing, block(a.markdown))
      } else {
        assert.equal(a.op, 'insert_markdown')
        if (a.at.preceding_block_id) p.blocks.push(block(a.markdown))
        else p.blocks.unshift(block(a.markdown))
      }
    }
    state.writes++
    p.seq++
    return { status: 'applied' }
  }
  return { call, pages, state, block }
}

test('automatic Space survives a lost creation receipt, reconnect and human edits without publishing history', async () => {
  const e = project()
  const { call, pages, state, block } = fake()
  state.loseReply = true
  e.s.outbox.push({
    target: 'team',
    key: 'old',
    body: 'prior secret',
    withheld: true,
  })
  e.s.chats = [
    {
      member: 'maya',
      key: 'a',
      text: 'private message',
      project: 'P1',
      at: 1,
      end: 2,
    },
  ]
  await assert.rejects(syncProject(e, call), /lost response/)
  assert.equal(state.created, 1)
  enqueue(e.s, 'team', 'Use quoted cells')
  await syncProject(e, call)
  assert.equal(e.s.outbox[1].delivered !== undefined, true)
  assert.equal(pages.size, 6)
  assert.equal(e.notes.size, 6)
  assert(!JSON.stringify([...pages]).includes('private message'))
  assert(!JSON.stringify([...pages]).includes('prior secret'))
  const writes = state.writes
  e.save()
  e.db.close()
  const again = new Engine(e.root)
  await syncProject(again, call)
  assert.equal(state.created, 1)
  assert.equal(state.writes, writes)
  const maya = pages.get(again.s.pages.maya.id)!
  maya.blocks[0] = block('Retain my own note')
  maya.seq++
  await syncProject(again, call)
  assert(again.shared().some((x) => x.text === 'Retain my own note'))
  assert(again.shared().some((x) => x.text.includes('Checked quoting')))
  assert.equal(maya.blocks.length, 2)
  state.shared = true
  await assert.rejects(syncProject(again, call), /Access lost/)
  assert.equal(state.writes, writes + 1)
  again.db.close()
})

test('agents receive each other’s notes, disconnect sticks and objectives stay isolated', async (ctx) => {
  const e = project()
  const { call, pages, block } = fake()
  await syncProject(e, call)
  const maya = pages.get(e.s.pages.maya.id)!
  maya.blocks.push(block('Test the quoted delimiter'))
  maya.seq++
  await syncProject(e, call)
  const inputs: string[] = []
  ctx.mock.method(Turn.prototype, 'structured', async (...args: unknown[]) => {
    inputs.push(String(args[3]))
    return { reply: 'OK', actions: [] }
  })
  const op = new Operator(e, async () => true)
  for (const id of Object.keys(e.s.members))
    await op.apply({
      action: 'chat',
      key: crypto.randomUUID(),
      project: 'P1',
      id,
      value: 'Status?',
    })
  assert.equal(inputs.length, 5)
  assert(inputs.every((p) => p.includes('Test the quoted delimiter')))
  await op.apply({
    action: 'remove',
    key: crypto.randomUUID(),
    project: 'P1',
    id: 'maya',
  })
  await syncProject(e, call)
  assert(!e.s.pages.maya)
  assert(!e.shared().some((x) => x.text.includes('quoted delimiter')))
  enqueue(e.s, 'team', 'Prior project')
  resetPages(e.s)
  assert(e.s.outbox.at(-1)?.withheld)
  assert.deepEqual(e.s.pages, {})
  e.db.close()
})
