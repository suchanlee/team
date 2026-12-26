import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { chromium } from 'playwright-core'
import { globSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
const replay = process.env.TEAM_REPLAY
  ? JSON.parse(readFileSync(process.env.TEAM_REPLAY, 'utf8'))
  : undefined
const full = process.env.LIVE_BROWSER === '1'
let harness
const chatTest = process.env.TEAM_CHAT
if (chatTest === 'isolated') {
  const { Engine } = await import('../src/engine.ts')
  const { Operator } = await import('../src/commands.ts')
  const { add } = await import('../src/model.ts')
  const { sample, project } = await import('../src/git.ts')
  const { mkdtempSync } = await import('node:fs')
  const e = new Engine(mkdtempSync(resolve('../../work', 'chat-browser-')))
  e.s.paused = true
  e.s.projects.push({
    ...project(e.root, sample(e.root), 'P1'),
    goal: 'Review CSV export',
    id: 'P1',
    check: 'node --check csv.js',
  })
  add(e.s, {
    owner: 'lead',
    kind: 'lead',
    title: 'Plan CSV review',
    stage: 'Done',
  })
  e.save()
  const op = new Operator(e, async () => true)
  const { readReply } = await import('../src/stream.ts')
  harness = async (args) => {
    if (args.stream)
      return {
        structuredContent: await readReply(e, args.stream, args.offset),
        content: [],
      }
    if (args.payload) await op.apply(JSON.parse(args.payload))
    return { structuredContent: { seq: e.s.seq, state: e.s }, content: [] }
  }
}
if (full) {
  const { Engine } = await import('../src/engine.ts')
  const { Operator } = await import('../src/commands.ts')
  const { mkdtempSync } = await import('node:fs')
  const e = new Engine(mkdtempSync(resolve('../../work', 'browser-')))
  console.log('Live scenario', e.root)
  const op = new Operator(e, async () => true)
  harness = async (args) => {
    if (args.payload) {
      const cmd = JSON.parse(args.payload)
      console.log('action', cmd.action)
      assert(['start', 'answer', 'replace', 'accept'].includes(cmd.action))
      assert(!cmd.extra && !Object.hasOwn(cmd, 'check'))
      if (cmd.action === 'start') assert(!cmd.value)
      if (cmd.action === 'accept') {
        const check = e.s.tasks.find((t) => t.kind === 'check')
        assert.equal(check.runs.at(-1).outcome, 'verified')
        assert(check.runs.at(-1).checksPassed && check.runs.at(-1).thread)
        assert(
          !e.s.tasks.some((t) => t.files.length && t.owner === check.owner),
        )
      }
      await op.apply(cmd)
    }
    return { structuredContent: { seq: e.s.seq, state: e.s }, content: [] }
  }
}
const streamHome = process.env.TEAM_STREAM_HOME
if (chatTest === 'stream')
  assert(streamHome && streamHome.startsWith('/tmp/team-stream-'))
const client = new Client({ name: 'team-test', version: '1.0.0' })
const cwd = resolve(process.argv[2] || 'plugin')
await client.connect(
  new StdioClientTransport({
    command: '/opt/homebrew/bin/node',
    args: ['./server.cjs'],
    env: chatTest === 'stream' ? { HOME: streamHome } : undefined,
    cwd,
  }),
)
const call = (name, args = {}) => client.callTool({ name, arguments: args })
const { tools } = await client.listTools()
assert.equal(tools.length, 3)
const meta = tools[0]._meta
assert.deepEqual(
  meta['openai/ui'].entrypoints.map((x) => x.type),
  ['global', 'thread'],
)
assert(tools.slice(1).every((t) => t._meta.ui.visibility.join() === 'app'))
assert(!(await call('open_engineering_team')).isError)
const {
  contents: [{ text: html }],
} = await client.readResource({ uri: meta.ui.resourceUri })
const browser = await chromium.launch({
  executablePath:
    process.env.CHROME ||
    globSync(
      homedir() +
        '/Library/Caches/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell',
    ).at(-1),
})
try {
  const page = await browser.newPage({ viewport: { width: 1320, height: 990 } })
  page.setDefaultTimeout(5000)
  if (replay)
    await page.clock.setFixedTime(
      new Date(
        Math.max(
          ...replay.tasks.flatMap((t) =>
            t.runs.map((r) => r.end || r.activityAt || r.start),
          ),
        ) + 5000,
      ),
    )
  const errors = []
  page.on('pageerror', (e) => {
    errors.push(e)
    console.error(e)
  })
  page.on('console', (m) => console.log(m.text().slice(0, 160)))
  await page.exposeFunction('callMCP', ({ name, arguments: args }) =>
    replay
      ? { structuredContent: { seq: replay.seq, state: replay }, content: [] }
      : harness
        ? harness(args)
        : call(name, args),
  )
  await page.setContent(
    '<style>body{margin:0}iframe{width:100vw;height:100vh;border:none}</style><iframe></iframe>',
  )
  await page.evaluate((html) => {
    const frame = document.querySelector('iframe')
    window.onmessage = async (e) => {
      const { method, id, params } = e.data
      if (id === undefined) return
      let result = {}
      if (method === 'ui/initialize')
        result = {
          protocolVersion: params.protocolVersion,
          hostInfo: { name: 'test', version: '1' },
          hostCapabilities: { serverTools: { listChanged: false } },
          hostContext: { theme: 'light', displayMode: 'fullscreen' },
        }
      if (method === 'tools/call') result = await window.callMCP(params)
      frame.contentWindow.postMessage({ jsonrpc: '2.0', id, result }, '*')
    }
    frame.srcdoc = html
  }, html)
  const ui = page.frameLocator('iframe')
  const button = (name) => ui.getByRole('button', { name, exact: true }).first()
  if (chatTest) {
    await ui.getByText('On this Mac').waitFor()
    await button('Messages').click()
    const write = ui.locator('.composer textarea')
    await write.waitFor()
    assert.equal(await ui.locator('.contacts button').count(), 5)
    await write.fill('Keep my draft')
    for (const agent of ['Maya', 'Noah', 'Zoe', 'Kai', 'Iris']) {
      await button('Message ' + agent).click()
      assert.equal(
        await write.getAttribute('placeholder'),
        'Message ' + agent + '…',
      )
    }
    assert.equal(await write.inputValue(), 'Keep my draft')
    if (chatTest === 'isolated') {
      await write.fill(
        'Delegate one read-only P1 investigation of csv.js to Zoe. Report how the export handles empty rows. Propose an issue now.',
      )
      await write.press('Enter')
      await ui.locator('.outgoing').first().waitFor()
      await button('Close').click()
      await button('Messages').click()
      await button('Apply delegation').waitFor({ timeout: 120000 })
      await page.screenshot({ path: '../../work/chat-proposal.png' })
      await button('Apply delegation').click()
      await ui
        .locator('.proposal button')
        .filter({ hasText: 'Applied · E2' })
        .click()
      await ui.locator('aside h2').waitFor()
      await button('Message Zoe').click()
      await write.fill('What task have you been assigned? Include its ID.')
      await button('Send message').click()
      await ui
        .locator('.chat-row:not(.outgoing) .bubble')
        .filter({ hasText: 'E2' })
        .waitFor({ timeout: 120000 })
    } else if (chatTest === 'stream') {
      const bubble = ui.locator('.chat-row:not(.outgoing) .bubble')
      const partial = ui.locator('.bubble[aria-busy=true]')
      for (const agent of ['Iris', 'Zoe']) {
        await button('Message ' + agent).click()
        await write.fill(
          'Answer a general question only. Give 12 numbered tips on CSV file formatting, one full sentence per line. No commands or changes.',
        )
        await write.press('Enter')
        await partial.waitFor({ timeout: 90000 })
        const first = await partial.innerText()
        const start = Date.now()
        assert(first.trim() && !first.includes('"reply"'))
        assert.equal(await ui.locator('.proposal').count(), 0)
        await button('Message Kai').click()
        assert.equal(await bubble.count(), 0)
        await button('Message ' + agent).click()
        await partial
          .filter({
            hasText: new RegExp('[\\s\\S]{' + (first.length + 1) + ',}'),
          })
          .waitFor()
        const next = await partial.innerText()
        assert(next.startsWith(first))
        await ui
          .locator('.chat-row:not(.outgoing) .bubble[aria-busy=false]')
          .waitFor({ timeout: 90000 })
        const last = await bubble.innerText()
        assert(last.startsWith(next) && last.length > next.length)
        assert.equal(await bubble.count(), 1)
        assert.equal(await button('Restore message').count(), 0)
        console.log(
          agent,
          first.length,
          'of',
          last.length,
          'chars visible',
          Date.now() - start,
          'ms before completion',
        )
      }
    } else if (chatTest === 'installed') {
      await write.fill(
        'Give me a short status update on this objective and any blockers. Include task IDs. No changes.',
      )
      const old = await ui.locator('.outgoing').count()
      await write.press('Enter')
      await ui.locator('.outgoing').nth(old).waitFor()
      await ui
        .locator('.typing')
        .waitFor({ state: 'detached', timeout: 150000 })
      assert.equal(await button('Restore message').count(), 0)
      await button('Close').click()
      await button('Messages').click()
      await ui.locator('.outgoing').nth(old).waitFor()
    }
    await page.screenshot({ path: '../../work/chat-' + chatTest + '.png' })
    await page.setViewportSize({ width: 367, height: 752 })
    await page.screenshot({
      path: '../../work/chat-' + chatTest + '-small.png',
    })
    assert(
      await page
        .frames()[1]
        .evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            document.querySelector('.inbox').scrollWidth <= innerWidth,
        ),
    )
    await button('Close').click()
    assert(
      await page
        .frames()[1]
        .evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    await page.setViewportSize({ width: 1320, height: 990 })
    console.log('CHAT PASS', chatTest)
  } else if (process.env.TEAM_MILESTONES) {
    page.setDefaultTimeout(20000)
    if (process.env.TEAM_SPACES) {
      await button('Manage').click()
      const panel = ui.locator('aside')
      await panel
        .getByText('All agents use this project Space.', { exact: false })
        .waitFor()
      assert.equal(await panel.locator('select option').count(), 6)
      for (const name of ['team', 'lead', 'maya', 'kai', 'zoe', 'noah']) {
        await panel.locator('select').selectOption(name)
        await panel.getByText(/Current · revision/).waitFor()
        assert.equal(
          await panel.getByPlaceholder('Existing page ID').count(),
          0,
        )
        await button('Open page').waitFor()
      }
      await button('Close').click()
      console.log('SPACES PASS 6')
    }
    const board = ui.getByRole('region', { name: 'Milestone progress' })
    const lines = board.locator('.ms-line')
    await lines.first().waitFor()
    assert((await lines.count()) >= 2)
    await page.screenshot({ path: '../../work/milestones.png' })
    await lines.first().click()
    await board
      .locator('.ms-panel button')
      .filter({ hasText: 'Delivered' })
      .click()
    await board.locator('.ms-task button').first().click()
    await ui.locator('aside .digest').waitFor()
    await button('Close').click()
    await button('Queue').click()
    if (process.env.DISMISSED) {
      await ui
        .locator('.filters button')
        .filter({ hasText: 'Dismissed' })
        .click()
      const item = ui.locator('.qrow[data-id="' + process.env.DISMISSED + '"]')
      await item.locator('.rowOpen').click()
      await ui
        .locator('aside')
        .getByText('Dismissed by Iris', { exact: true })
        .waitFor()
      assert.equal(
        await ui
          .locator('aside')
          .getByText('Controls', { exact: true })
          .count(),
        0,
      )
      await button('Close').click()
    }
    await button('Milestones').click()
    await page.setViewportSize({ width: 372, height: 820 })
    await board.waitFor()
    assert(
      await page
        .frames()[1]
        .evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    await page.setViewportSize({ width: 1320, height: 990 })
    console.log('MILESTONES PASS', await lines.count())
  } else if (process.env.TEAM_PIPELINE) {
    page.setDefaultTimeout(30000)
    const bar = ui.locator('.streams')
    await bar.waitFor()
    const stream = bar
      .getByRole('button', { name: /^(Integration|Verification)/ })
      .and(bar.locator('button:enabled'))
      .first()
    await stream.click()
    const summary = ui
      .locator('aside summary')
      .filter({ hasText: 'Integration group' })
    await summary.click()
    assert(await summary.locator('..').locator('button').count())
    await button('Close').click()
    await page.screenshot({ path: '../../work/pipeline.png' })
    await page.setViewportSize({ width: 372, height: 820 })
    assert(
      await page
        .frames()[1]
        .evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    console.log(
      'PIPELINE UI PASS',
      (await bar.innerText()).replaceAll('\n', ' '),
    )
  } else if (process.env.TEAM_FEED) {
    const feed = ui.getByRole('region', { name: 'Activity' })
    const posts = feed.locator('.post')
    await posts.first().waitFor()
    await button('Lanes').click()
    await page.screenshot({ path: '../../work/feed-compact.png' })
    await button('Expand activity').click()
    await ui.locator('.bottom[data-full=true]').waitFor()
    await page.screenshot({ path: '../../work/feed.png' })
    assert(!(await feed.locator('.event').count()))
    assert(
      !(await feed
        .locator('.post-text')
        .filter({
          hasText:
            /^(Changed |Assigned to |Started ·|Passed |Done ·|Exit [0-9])/,
        })
        .count()),
    )
    const reviews = feed
      .locator('.post[data-active=false][data-run]')
      .filter({ hasText: 'Found issues' })
    const past = (await reviews.count())
      ? reviews.first()
      : feed.locator('.post[data-active=false][data-run]').first()
    const owner = await past.getAttribute('data-agent')
    await feed.getByLabel('Filter activity by agent').selectOption(owner)
    assert(
      (await posts.evaluateAll(
        (nodes) => new Set(nodes.map((n) => n.dataset.agent)).size,
      )) === 1,
    )
    const prior = (await reviews.count())
      ? reviews.last()
      : feed.locator('.post[data-active=false][data-run]').last()
    const priorId = await prior.getAttribute('data-task')
    const body = await prior.locator('.post-text').innerText()
    await prior.click()
    await ui.locator('aside .digest').waitFor()
    assert((await ui.locator('aside h3').first().innerText()).includes(priorId))
    await ui.locator('aside').getByText('Full handoff', { exact: true }).click()
    const full = await ui.locator('aside pre:visible').first().innerText()
    assert(
      full
        .replace(/\s+/g, ' ')
        .replace(/\*\*|`/g, '')
        .trim()
        .includes(body.slice(0, 50)),
    )
    await button('Close').click()
    await feed.getByLabel('Filter activity by agent').selectOption('')
    await button('Log').click()
    await feed.locator('.event').first().waitFor()
    await button('Updates').click()
    await posts.first().waitFor()
    await page.setViewportSize({ width: 372, height: 820 })
    await page.screenshot({ path: '../../work/feed-small.png' })
    assert(
      await page
        .frames()[1]
        .evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    await page.setViewportSize({ width: 1320, height: 990 })
    console.log('ACTIVITY PASS', await posts.count())
  } else if (process.env.TEAM_LANES) {
    await button('Queue').click()
    await ui.locator('.qrow[data-id]').first().waitFor()
    await button('Lanes').click()
    const board = ui.locator('.board .grid')
    const size = async () =>
      board.evaluate((el) => ({
        height: Math.round(el.getBoundingClientRect().height),
        width: Math.round(el.getBoundingClientRect().width),
        bottom: Math.round(el.getBoundingClientRect().bottom),
        cards: el.querySelectorAll('.tile').length,
        overflow:
          el.scrollWidth > el.clientWidth ||
          el.parentElement.scrollWidth > el.parentElement.clientWidth,
      }))
    await board.waitFor()
    const initial = await size()
    console.log('Lanes', initial)
    assert(initial.bottom < 990 && !initial.overflow)
    assert(
      await board.evaluate(
        (el) => el.parentElement.scrollHeight <= el.parentElement.clientHeight,
      ),
    )
    assert(
      (await board.locator('.tile.Done').count()) <=
        (await board.locator('.rowhead').count()),
    )
    await page.screenshot({
      path: '../../work/lanes-' + process.env.TEAM_LANES + '.png',
    })
    const history = board
      .locator('.cell[data-stage=Done]')
      .filter({ has: ui.locator('.fold') })
      .first()
    if (await history.count()) {
      await history.locator('.fold').click()
      assert((await history.locator('.tile').count()) > 1)
      await history.locator('.tile').last().click()
      await ui.locator('aside h2').waitFor()
      assert(!(await size()).overflow)
      await button('Close').click()
      await history.locator('.fold').click()
      assert.equal(await history.locator('.tile').count(), 1)
    }
    await button('Open only').click()
    assert.equal(await board.locator('.tile.Done').count(), 0)
    if (await board.count())
      assert(
        (await board.locator('.rowhead').count()) <=
          (await board.locator('.tile').count()),
      )
    await button('Open only').click()
    for (const g of ['Dependency', 'Objective', 'Member'])
      await ui.getByLabel('Group by').selectOption(g)
    for (const width of [850, 700, 372]) {
      await page.setViewportSize({ width, height: 820 })
      assert(!(await size()).overflow)
      assert(
        await page
          .frames()[1]
          .evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      )
    }
    await page.screenshot({ path: '../../work/lanes-small.png' })
    await page.setViewportSize({ width: 1320, height: 990 })
    console.log('LANES PASS')
  } else if (process.env.TEAM_DAG) {
    await button('Queue').click()
    await ui.locator('.qrow[data-id]').first().waitFor()
    await button('DAG').click()
    const nodes = ui.locator('.dag-node')
    await nodes.first().waitFor()
    assert(await ui.locator('.dag-wires>path').count())
    await page.screenshot({ path: '../../work/dag.png' })
    const node = ui.locator('.dag-node[data-group=false]').first()
    const id = await node.getAttribute('data-id')
    await node.click()
    await ui.locator('aside .digest').waitFor()
    await button('Trace ' + id).click()
    await page.screenshot({ path: '../../work/dag-trace.png' })
    await button('Trace ' + id + ' ×').click()
    await button('Close').click()
    await button('All').click()
    await button('Fit').click()
    await page.screenshot({ path: '../../work/dag-all.png' })
    if (process.env.TEAM_CONFLICT) {
      const resolved = ui
        .locator('.dag-node[data-conflict=true][data-stage=Done]')
        .first()
      await resolved.waitFor()
      assert(await ui.locator('.dag-wires>path.conflict').count())
      await resolved.click()
      await ui.locator('aside .digest').waitFor()
      assert.match(await ui.locator('aside h2').innerText(), /Resolve/)
      await ui.locator('aside').getByText('Checks passed · Show output').click()
      await ui
        .locator('aside pre:visible')
        .filter({ hasText: 'PASS · node --test' })
        .first()
        .waitFor()
      await page.screenshot({ path: '../../work/conflict-detail.png' })
      await button('Close').click()
    }
    const group = ui.locator('.dag-node[data-group=true]').first()
    if (await group.count()) {
      const first = await group.getAttribute('data-id')
      await group.click()
      await ui
        .locator('.dag-node[data-id="' + first + '"][data-group=false]')
        .waitFor()
      const search = ui.getByLabel('Find in DAG')
      await search.fill(first)
      await search.press('Enter')
      await button('Trace ' + first).waitFor()
      await button('Close').click()
    }
    if (
      (await button('Expand all').count()) &&
      (await button('Expand all').isEnabled())
    ) {
      await button('Expand all').click()
      assert.equal(await ui.locator('.dag-node[data-group=true]').count(), 0)
      await button('Group').click()
    }
    if (await button('Open').isEnabled()) await button('Open').click()
    await button('Zoom in').click()
    await button('Zoom out').click()
    await ui.getByTitle('Reset zoom').click()
    await page.setViewportSize({ width: 372, height: 820 })
    await page.screenshot({ path: '../../work/dag-narrow.png' })
    assert(
      await page
        .frames()[1]
        .evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    await page.setViewportSize({ width: 1320, height: 990 })
    console.log('DAG PASS')
  } else if (process.env.TEAM_AGENTS && replay) {
    await button('Queue').click()
    await ui.locator('.qrow[data-id="E2"] .rowOpen').click()
    const detail = ui.locator('aside .execution').first()
    await detail.locator('summary').click()
    const info = await detail.innerText()
    for (const term of [
      'gpt-6.3-astra',
      'medium',
      'high',
      'csv_contract',
      'follow-up',
      'released',
    ])
      assert(info.includes(term), term)
    await page.screenshot({ path: '../../work/helper-lifecycle.png' })
    await button('Close').click()
    await ui.getByTitle('Team settings').click()
    await ui.locator('.effort-line').first().waitFor()
    assert((await ui.locator('aside').innerText()).includes('2/2 passed'))
    await button('Close').click()
    console.log('AGENT UI PASS')
  } else if (process.env.TEAM_BOARD || replay) {
    const overview = ui.getByRole('region', { name: 'Team status' })
    await overview.waitFor()
    if (process.env.TEAM_WATCH) {
      const first = await overview.locator('.signal').innerText()
      console.log('Watching live status', first)
      await overview
        .locator('.signal')
        .filter({ hasText: process.env.TEAM_BOARD })
        .waitFor({ timeout: 120000 })
    }
    const label = await overview.locator('.signal').innerText()
    console.log('Current status', label)
    if (process.env.TEAM_BOARD) assert.equal(label, process.env.TEAM_BOARD)
    await page.screenshot({ path: '../../work/board-' + label + '.png' })
    await overview.locator('.stripline button').click()
    await ui.locator('aside h2').waitFor()
    await ui.locator('aside .digest').waitFor()
    assert.equal(await ui.locator('aside pre:visible').count(), 0)
    await page.screenshot({ path: '../../work/inspector-' + label + '.png' })
    await ui
      .locator('aside')
      .getByText('Brief & scope', { exact: true })
      .click()
    await ui.locator('aside pre:visible').first().waitFor()
    if (label === 'Ready for review')
      await button('Accept verified result').waitFor()
    assert.equal(await ui.getByText('Attempts', { exact: true }).count(), 0)
    await button('Close').click()
    for (const link of await overview.locator('.audit').all()) {
      await link.click()
      await ui.locator('aside h2').waitFor()
      await button('Close').click()
    }
    await page.setViewportSize({ width: 372, height: 820 })
    await page
      .frames()[1]
      .evaluate(() => (document.documentElement.style.colorScheme = 'dark'))
    await page.screenshot({ path: '../../work/narrow-' + label + '.png' })
    assert(
      await page
        .frames()[1]
        .evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    await page.setViewportSize({ width: 1320, height: 990 })
    await page
      .frames()[1]
      .evaluate(() => (document.documentElement.style.colorScheme = 'light'))
  } else if (process.env.CHECK_LIVE || full) {
    await ui.getByText('On this Mac').waitFor()
    await button('Try live sample').click()
    await button('Run live sample').waitFor()
    assert.equal(
      await ui.getByText('Combined check', { exact: true }).count(),
      0,
    )
    assert.equal(await ui.locator('aside input').count(), 1)
    assert.equal(await ui.locator('aside textarea').count(), 1)
    await ui.getByText(/The lead chooses checks/).waitFor()
    await page.screenshot({ path: '../../work/new-objective.png' })
    if (full) {
      page.setDefaultTimeout(300000)
      await button('Run live sample').click()
      await Promise.race([
        ui.locator('.attention .decision').waitFor(),
        ui
          .getByRole('alert')
          .waitFor()
          .then(async () => {
            throw Error(await ui.getByRole('alert').textContent())
          }),
      ])
      await ui.locator('.decision .tag').first().click()
      await button('Fresh thread').click()
      await ui
        .locator('aside')
        .getByText('Fresh session requested', { exact: true })
        .first()
        .waitFor()
      await button('Close').click()
      await ui.locator('.decision .wrap button').first().click()
      await ui
        .locator('aside')
        .getByText('Decision received', { exact: true })
        .first()
        .waitFor()
      await button('Close').click()
      await button('Lanes').click()
      const verified = ui
        .locator('.tile.Review')
        .filter({ hasText: 'Combined verification' })
      await Promise.race([
        verified.waitFor(),
        ui
          .locator('.tile.Stopped')
          .first()
          .waitFor()
          .then(async () => {
            throw Error(
              'Stopped · ' +
                (await ui.locator('.tile.Stopped').first().innerText()),
            )
          }),
      ])
      await verified.click()
      await ui.locator('aside').getByText('Checks passed · Show output').click()
      await ui
        .locator('aside')
        .getByText(/PASS · node --test/)
        .first()
        .waitFor()
      await page.screenshot({ path: '../../work/verified.png' })
      await button('Accept verified result').click()
      await ui.getByText(/Accepted · changes/).waitFor()
      await button('Close').click()
      console.log('LIVE BROWSER PASS')
    } else await button('Close').click()
  }
  if (await button('Queue').count()) await button('Queue').click()
  await button('Demo').click()
  await button('CSV').waitFor()
  // Exercise a host stylesheet loaded after the dashboard's styles.
  const proportional = await ui.locator('body').evaluate((body) => {
    const style = document.createElement('style')
    style.textContent =
      'body, body * { font-family: Arial, sans-serif !important }'
    document.head.append(style)
    const ctx = document.createElement('canvas').getContext('2d')
    const selectors = [
      'header b',
      '.rowOpen',
      '.agent .focus',
      '.post-text',
      'input',
      'select',
    ]
    const failures = selectors.filter((selector) => {
      const item = body.querySelector(selector)
      if (!item) throw Error('Missing typography sample ' + selector)
      const css = getComputedStyle(item)
      ctx.font = css.fontWeight + ' ' + css.fontSize + ' ' + css.fontFamily
      return (
        ctx.measureText('iiiiiiii').width !== ctx.measureText('WWWWWWWW').width
      )
    })
    style.remove()
    return failures
  })
  assert.deepEqual(
    proportional,
    [],
    'Dashboard text must stay fixed-width in the host',
  )
  await page.screenshot({ path: '../../work/board.png' })
  await ui.locator('.qrow[data-id]').first().locator('.rowOpen').click()
  await button('View in DAG').click()
  await ui.locator('.dag-node[aria-pressed=true]').waitFor()
  await button('Close').click()
  await button('Queue').click()
  await button('Issue').click()
  await ui
    .getByLabel('Deliverable and acceptance criteria')
    .fill('Test duplicate columns')
  await ui.locator('aside').getByLabel('Priority').selectOption('P1')
  await button('Queue issue').click()
  await ui.locator('.filters').getByText('Queued', { exact: false }).click()
  await ui.getByLabel('Filter issues').fill('duplicate columns')
  const item = ui.locator('.qrow[data-id]')
  assert.equal(await item.count(), 1)
  await item.locator('select').selectOption('P0')
  assert.equal(await item.locator('select').inputValue(), 'P0')
  await item.locator('.rowOpen').click()
  assert.equal(
    await ui.locator('aside h2').innerText(),
    'Test duplicate columns',
  )
  await button('Close').click()
  await ui.getByLabel('Filter issues').fill('')
  await ui.locator('.filters button').first().click()
  await button('CSV').click()
  assert.equal(await ui.locator('.attention .decision').count(), 1)
  await button('Custom…').click()
  await ui.getByPlaceholder('Give instructions to the lead').fill('Use 90 days')
  await button('Send').click()
  await ui
    .locator('.post-text')
    .filter({ hasText: 'Default date range? You replied “Use 90 days”' })
    .waitFor()
  await button('Log').click()
  await ui.getByText('Decided · Use 90 days').waitFor()
  await button('Updates').click()
  await button('Lanes').click()
  await ui.locator('.tile').first().click()
  await ui.locator('aside h2').waitFor()
  await button('Close').click()
  for (const g of ['Dependency', 'Objective', 'Member'])
    await ui.getByLabel('Group by').selectOption(g)
  await ui.getByTitle('Reset demo').click()
  await page.setViewportSize({ width: 367, height: 765 })
  await page
    .frames()[1]
    .evaluate(() => (document.documentElement.style.colorScheme = 'dark'))
  await page.screenshot({ path: '../../work/narrow.png' })
  assert(
    await page
      .frames()[1]
      .evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  )
  await button('CSV').click()
  assert.deepEqual(errors, [])
  console.log(
    'MCP metadata, board, inspector, grouping, narrow panel, decisions passed',
  )
} finally {
  await browser.close()
  await client.close()
}
