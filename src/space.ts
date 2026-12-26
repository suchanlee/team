import { RPC } from './rpc.ts'
import { createHash } from 'node:crypto'
export interface Binding {
  id: string
  title: string
  url: string
  seq: number
  acl: string
  status: string
  auto?: { space: string; block?: string; hash?: string }
  previous?: number
  error?: string
}
export interface Entry {
  key: string
  target: string
  body: string
  delivered?: number
  attempted?: boolean
  withheld?: boolean
}
export type Reader = (op: string, args: any) => Promise<any>
export async function connected<T>(
  cwd: string,
  fn: (call: Reader) => Promise<T>,
  authorize?: (identity: string) => void,
) {
  const rpc = new RPC(cwd)
  try {
    await rpc.ready
    authorize?.(await rpc.principal())
    const threadId = (
      await rpc.call('thread/start', {
        cwd,
        ephemeral: true,
        sandbox: 'read-only',
        approvalPolicy: 'never',
      })
    ).thread.id
    const { data } = await rpc.call('mcpServerStatus/list', {
      serverName: 'codex_apps',
      threadId,
    })
    return await fn(async (op, args) => {
      const tool = 'chatgpt_space.' + op
      if (!data[0]?.tools[tool]?.inputSchema)
        throw Error('Offline · Pages tool unavailable')
      const r = await rpc.call('mcpServer/tool/call', {
        threadId,
        server: 'codex_apps',
        tool,
        arguments: args,
      })
      if (r.isError) throw Error('Access lost or Pages request rejected')
      return r.structuredContent ?? JSON.parse(r.content[0].text)
    })
  } finally {
    rpc.stop()
  }
}
export async function createPage(
  call: Reader,
  title: string,
  key: string,
  parent?: string,
) {
  const x = await call('create_page', {
    title,
    initial_blocks: ['Engineering Team records approved project updates here.'],
    idempotency_key: key,
    ...(parent ? { parent_page_id: parent } : {}),
  })
  return String(x.metadata.page_id)
}
export async function inspect(
  call: Reader,
  id: string,
  personal = false,
  space?: string,
) {
  const args = { page_id: id }
  const [p, s] = await Promise.all([
    call('read_page', args),
    call('get_page_sharing', args),
  ])
  const m = p.metadata,
    blocks = p.content.blocks as {
      id: string
      hash: string
      markdown: string
      kind: string
    }[]
  if (
    !m?.access?.can_read ||
    !m.access.can_write ||
    p.content.page_id !== id ||
    m.deleted_at ||
    s.next_cursor ||
    s.inherited_access?.complete !== true ||
    s.inherited_workspace_link_access?.complete !== true
  )
    throw Error('Access lost · check page permissions')
  if (
    personal &&
    (s.space_id ||
      s.shares?.length ||
      s.inherited_access.sources.length ||
      s.inherited_workspace_link_access.sources.length ||
      m.drive_scope !== 'personal')
  )
    throw Error('Access lost · notebook must be private')
  if (
    space &&
    (m.drive_space_id !== space ||
      (s.space_id && s.space_id !== space) ||
      m.drive_scope !== 'space' ||
      !Array.isArray(s.shares) ||
      s.shares.length ||
      s.inherited_access.sources?.length !== 0 ||
      s.inherited_workspace_link_access.sources?.length !== 0)
  )
    throw Error(
      'Access lost · automatic context requires an owner-only project Space',
    )
  if (blocks.some((b) => b.kind !== 'markdown'))
    throw Error('Conflict · page contains agent instructions')
  const acl = createHash('sha256')
    .update(
      JSON.stringify([
        s.owner,
        s.workspace_id,
        s.space_id,
        s.shares,
        s.inherited_access,
        s.inherited_workspace_link_access,
        m.parent,
      ]),
    )
    .digest('hex')
  const binding: Binding = {
    id,
    title: m.title,
    url: m.url,
    seq: m.current_sequence,
    acl,
    status: 'Current',
  }
  return { binding, blocks, stream: m.stream_kind || 'content' }
}
export async function syncPage(
  call: Reader,
  b: Binding,
  entries: Entry[],
  personal: boolean,
  accept = false,
  summary?: string,
  initial?: Awaited<ReturnType<typeof inspect>>,
) {
  const auto = b.auto
  let page = initial ?? (await inspect(call, b.id, personal, auto?.space))
  const verify = () => {
    if (page.binding.acl !== b.acl)
      throw Error('Access lost · sharing changed, bind again')
    if (!Number.isInteger(page.binding.seq))
      throw Error('Conflict · missing revision')
  }
  verify()
  const found = (e: Entry) =>
    page.blocks.some(
      (x) =>
        plain(x.markdown).includes(e.key) &&
        plain(x.markdown).includes(clean(e.body)),
    )
  const waiting = entries.filter(
    (e) => !e.delivered && !e.withheld && !found(e),
  )
  if (
    !auto &&
    b.seq !== page.binding.seq &&
    !accept &&
    !entries.some((e) => e.attempted && !e.delivered && found(e))
  ) {
    b.previous = page.binding.seq
    throw Error('Conflict · review updated page before refreshing')
  }
  if (accept && b.previous != null && page.binding.seq !== b.previous) {
    b.previous = page.binding.seq
    throw Error('Conflict · page changed again')
  }
  const operations: object[] = []
  const match = () => page.blocks.find((x) => plain(x.markdown) === summary)
  if (auto && summary && !match()) {
    const first = page.blocks[0]
    const template =
      page.binding.seq === 0 &&
      ((page.blocks.length === 3 &&
        first.markdown.startsWith('## About ') &&
        plain(page.blocks[1].markdown) ===
          'Describe what this space is for, or ask ChatGPT to help you get started' &&
        page.blocks[2].markdown.startsWith('\x60\x60\x60codex-prompt')) ||
        (page.blocks.length === 1 && first.markdown === notebookIntro))
    const prior = template
      ? first
      : page.blocks.find((x) => x.id === auto.block && x.hash === auto.hash)
    if (prior) {
      operations.push({
        op: 'replace_block_markdown',
        block_id: prior.id,
        expected_hash: prior.hash,
        markdown: summary,
      })
      if (template)
        for (const x of page.blocks.slice(1))
          operations.push({
            op: 'delete_block',
            block_id: x.id,
            expected_hash: x.hash,
          })
    } else {
      // Preserve human edits, including edits to the old generated summary.
      operations.push({
        op: 'insert_markdown',
        at: {
          kind: 'between_blocks',
          preceding_block_id: null,
          following_block_id: first?.id ?? null,
        },
        markdown: summary,
      })
    }
  }
  if (waiting.length) {
    if (waiting.some((e) => e.attempted) && !accept)
      throw Error('Conflict · unconfirmed save, inspect before retry')

    const end = page.blocks.at(-1)
    operations.push({
      op: 'insert_markdown',
      at: {
        kind: 'between_blocks',
        preceding_block_id: end?.id ?? null,
        following_block_id: null,
      },
      markdown: waiting.map((e) => clean(e.body) + ' · ' + e.key).join('\n\n'),
    })
  }
  if (operations.length) {
    const result = await call('edit_page', {
      page_id: b.id,
      stream_kind: page.stream,
      base_sequence: page.binding.seq,
      operations,
    })
    if (
      result?.isError ||
      result?.error ||
      result?.status === 'ignored' ||
      result?.operations?.some?.((x: any) => x.ignored_reason)
    )
      throw Error('Conflict · save declined')
    page = await inspect(call, b.id, personal, auto?.space)
    verify()
  }
  if (auto && summary) {
    const block = match()
    if (!block) throw Error('Conflict · verify project summary in Pages')
    auto.block = block.id
    auto.hash = block.hash
  }
  for (const e of entries)
    if (!e.withheld && !e.delivered && found(e)) e.delivered = Date.now()
  if (waiting.some((e) => !e.delivered))
    throw Error('Conflict · confirm the save in Pages')
  Object.assign(b, page.binding, { error: undefined, previous: undefined })
  return page.blocks
    .filter((x) => !auto || x.id !== auto.block)
    .slice(-15)
    .map((x) => ({
      page: b.id,
      revision: b.seq,
      block: x.id,
      text: x.markdown.slice(0, 500),
    }))
}
export const notebookIntro =
  'Project handoffs and notes for the engineering team.'
function plain(markdown: string) {
  return markdown.replace(/\\([^\p{L}\p{N}])/gu, '$1')
}
export function clean(s: string) {
  return s
    .replace(/[^\p{L}\p{N} ,.!?;:()/-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 800)
}
