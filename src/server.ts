import { compactSnapshot } from './snapshot.ts'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createConnection } from 'node:net'
import { z } from 'zod'
import { home, socket } from './paths.ts'
import { DatabaseSync } from 'node:sqlite'
import { dashboard } from './model.ts'
const icons = [
  {
    src:
      'data:image/svg+xml;base64,' +
      readFileSync(join(__dirname, 'icon.svg')).toString('base64'),
    mimeType: 'image/svg+xml',
  },
]
const server = new McpServer({
  name: 'engineering-team',
  version: '1.0.0',
  icons,
})
const resourceUri = 'ui://engineering-team/overview-v1.html'
registerAppResource(server, 'Engineering Team', resourceUri, {}, async () => ({
  contents: [
    {
      uri: resourceUri,
      mimeType: RESOURCE_MIME_TYPE,
      text: readFileSync(join(__dirname, 'index.html'), 'utf8'),
    },
  ],
}))
registerAppTool(
  server,
  'open_engineering_team',
  {
    title: 'Engineering Team',
    description: 'Open the local engineering team dashboard.',
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: false },
    _meta: {
      ui: { resourceUri },
      'openai/ui': { entrypoints: [{ type: 'global' }, { type: 'thread' }] },
    },
  },
  async () => ({ content: [{ type: 'text', text: 'Engineering Team' }] }),
)
function request(payload: object): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const c = createConnection(socket, () =>
      c.write(JSON.stringify(payload) + '\n'),
    )
    c.setTimeout(76000, () => c.destroy(Error('Service timed out')))
    let result = ''
    c.setEncoding('utf8')
      .on('data', (d) => (result += d))
      .on('error', () => reject(Error('Local service offline')))
      .on('end', () => {
        try {
          resolve(JSON.parse(result))
        } catch {
          reject(Error('Lost service connection'))
        }
      })
  })
}
// Avoid waiting for a busy scheduler to drain hundreds of worker events.
// WAL readers see a single committed snapshot. Mutations still use the
// service and its normal version, identity and confirmation checks.
function readDashboard(seq?: number) {
  try {
    const pid = Number(readFileSync(join(home, 'service.pid'), 'utf8'))
    if (!Number.isSafeInteger(pid) || pid < 1) throw Error('No live service')
    process.kill(pid, 0)
    const db = new DatabaseSync(join(home, 'team.sqlite'), { readOnly: true })
    try {
      const row = db.prepare('SELECT body FROM state WHERE id=1').get()
      return dashboard(JSON.parse(String(row?.body)), seq)
    } finally {
      db.close()
    }
  } catch {
    return request({ seq })
  }
}
for (const write of [false, true])
  registerAppTool(
    server,
    write ? 'team_action' : 'team_snapshot',
    {
      title: write ? 'Confirm action on this Mac' : 'Refresh engineering team',
      inputSchema: {
        seq: z.number().optional(),
        stream: z.uuid().optional(),
        offset: z.number().int().nonnegative().optional(),
        detail: z
          .string()
          .regex(/^E[0-9]+$/)
          .optional(),
        payload: z.string().max(14000).optional(),
      },
      annotations: { readOnlyHint: !write, openWorldHint: write },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ seq, payload, detail, stream, offset }) => {
      try {
        if (!write && stream)
          return {
            content: [],
            structuredContent: await request({ stream, offset }),
          }
        const result = write
          ? await request({ command: JSON.parse(payload || '{}') })
          : await readDashboard(seq)
        return {
          content: [],
          structuredContent: compactSnapshot(result, detail),
        }
      } catch (e: any) {
        return {
          content: [{ type: 'text' as const, text: e.message }],
          isError: true,
        }
      }
    },
  )
server.connect(new StdioServerTransport()).catch(() => process.exit(1))
