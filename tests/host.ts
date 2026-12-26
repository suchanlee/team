import assert from 'node:assert/strict'
import { RPC } from '../src/rpc.ts'

// Exercise the same thread-scoped operations as the desktop extension host.
// A catalog entry alone does not prove that the active host can load it.
const host = new RPC(process.cwd())
try {
  await host.ready
  const { thread } = await host.call('thread/start', {
    ephemeral: true,
    cwd: process.cwd(),
    sandbox: 'read-only',
    approvalPolicy: 'never',
  })
  const scope = { server: 'engineering-team', threadId: thread.id }
  const { data } = await host.call('mcpServerStatus/list', {
    serverName: scope.server,
    threadId: thread.id,
  })
  const tool = 'open_engineering_team'
  const metadata = data.find((item: any) => item.name === scope.server)?.tools[
    tool
  ]?._meta
  assert(metadata?.ui?.resourceUri, 'Missing installed app entrypoint')
  const call = (tool: string, args = {}) =>
    host.call('mcpServer/tool/call', { ...scope, tool, arguments: args })
  const stream = crypto.randomUUID()
  const [resource, opened, snapshot, preview] = await Promise.all([
    host.call('mcpServer/resource/read', {
      ...scope,
      uri: metadata.ui.resourceUri,
    }),
    call(tool),
    call('team_snapshot'),
    call('team_snapshot', { stream, offset: 0 }),
  ])
  assert(resource.contents[0].text.includes('<title>Engineering Team</title>'))
  assert.equal(opened.content[0].text, 'Engineering Team')
  assert(
    !snapshot.isError && Number.isInteger(snapshot.structuredContent?.seq),
    'Local service not responding',
  )
  assert.deepEqual(preview.structuredContent, {
    key: stream,
    done: true,
    text: '',
  })
  console.log(
    'A fresh Codex extension host loaded the dashboard and verified live state and the message stream endpoint.',
  )
} finally {
  host.stop()
}
