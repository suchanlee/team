// End-to-end scenario for the local document workspace pilot, using a clean profile.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { globSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
const dir = resolve(process.argv[2])
const b = await chromium.launch({
  executablePath:
    process.env.CHROME ||
    globSync(
      homedir() +
        '/Library/Caches/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell',
    ).at(-1),
})
try {
  const page = await b.newPage({ viewport: { width: 1240, height: 860 } })
  const errors = []
  page.on('pageerror', (e) => {
    console.error(e.message)
    errors.push(e.message)
  })
  page.setDefaultTimeout(3500)
  await page.route('**/*', (route) =>
    route
      .request()
      .url()
      .startsWith(pathToFileURL(dir).href + '/')
      ? route.continue()
      : route.abort(),
  )
  await page.goto(pathToFileURL(join(dir, 'index.html')).href)
  const el = (s) => page.locator(s)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const field = (name) => page.getByLabel(name, { exact: true })
  const fill = async (where, value) => {
    await where.fill(value)
    await where.blur()
  }
  const block = (type) => field('Append block').selectOption(type)
  await el('#empty').click()
  await fill(el('#title'), 'Launch notes')
  await button('Append paragraph').click()
  await el('textarea').first().fill('Keep the first paragraph.')
  await el('textarea').first().press('End')
  await el('textarea').first().press('Enter')
  await el('textarea').nth(1).fill('Second paragraph')
  await block('checklist')
  await el('textarea').last().fill('Run the browser checks')
  await field('Completed').check()
  await block('table')
  await field('Row 1, column 1').fill('Milestone')
  await button('Add row').click()
  await button('Add column').click()
  await field('Row 4, column 4').fill('Complete')
  assert.equal(await el('.be-grid input').count(), 16)
  await block('database')
  await button('+ Property').click()
  await field('Property name').fill('Score')
  await field('Property type').selectOption('number')
  await button('Save property').click()
  for (const [name, score] of [
    ['Docs', '12'],
    ['Release', '4'],
  ]) {
    await button('+ Record').click()
    await fill(field('Name').last(), name)
    await fill(field('Score').last(), score)
  }
  page.once('dialog', (dialog) => dialog.accept('Priority'))
  await button('+ View').click()
  await field('Sort by').selectOption({ label: 'Score' })
  assert.equal(await field('Name').first().inputValue(), 'Release')
  await field('Filter by').selectOption({ label: 'Score' })
  await field('Condition').selectOption('above')
  await fill(field('Filter value'), '5')
  assert.equal(await field('Name').count(), 1)
  assert.equal(await field('Name').first().inputValue(), 'Docs')
  await page.reload()
  assert.equal(await el('#title').inputValue(), 'Launch notes')
  assert.equal(await el('textarea').nth(1).inputValue(), 'Second paragraph')
  assert.equal(await field('Completed').isChecked(), true)
  assert.equal(await field('Row 4, column 4').inputValue(), 'Complete')
  assert.equal(await field('Name').count(), 1)
  assert.equal(await field('Name').first().inputValue(), 'Docs')
  assert.equal(
    await el('[aria-label="Saved view"] option:checked').textContent(),
    'Priority',
  )
  await button('Clear filter').click()
  assert.deepEqual(
    await field('Score').evaluateAll((rows) => rows.map((r) => r.value)),
    ['4', '12'],
  )
  await el('#create').click()
  await fill(el('#title'), 'Another page')
  await el('#search').fill('Launch')
  await el('#search').press('Enter')
  assert.equal(await el('#title').inputValue(), 'Launch notes')
  assert.equal(
    await el('textarea').first().inputValue(),
    'Keep the first paragraph.',
  )
  await page.screenshot({
    path: '../../work/workspace-desktop.png',
    fullPage: true,
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await el('#menu').click()
  await page.getByRole('button', { name: 'Another page' }).click()
  assert.equal(await el('#title').inputValue(), 'Another page')
  await el('#menu').click()
  await page.getByRole('button', { name: 'Launch notes' }).click()
  await page.screenshot({
    path: '../../work/workspace-mobile.png',
    fullPage: true,
  })
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  )
  const invalidBlocks = [
    null,
    ...[[null], 'bad', [[], ['valid'], null]].map((rows) => ({
      type: 'table',
      rows,
    })),
    ...[
      { properties: [null] },
      { views: [null] },
      { records: [{ id: 'r' }] },
      { properties: [{ id: 's', type: 'select' }] },
      { views: [{ filter: { property: 'missing' } }] },
    ].map((fields) => ({ type: 'database', ...fields })),
  ]
  for (const bad of invalidBlocks) {
    await page.evaluate(
      (block) =>
        localStorage.setItem(
          'workspace.v1',
          JSON.stringify({
            pages: [{ id: 'p', title: 'malformed', blocks: [block] }],
            activePageId: 'p',
          }),
        ),
      bad,
    )
    await page.reload()
    assert.deepEqual(errors, [])
    assert(await el('#empty').isVisible(), JSON.stringify(bad))
  }
  for (const id of [null, 'duplicate']) {
    await page.evaluate((id) => {
      const records = ['A', 'B'].map((value) => ({
        ...(id ? { id } : {}),
        values: { name: value },
      }))
      const block = {
        id: 'db',
        type: 'database',
        properties: [{ id: 'name', name: 'Name', type: 'text' }],
        views: ['All', 'Second'].map((name) => ({
          name,
          ...(id ? { id } : {}),
        })),
        activeViewId: id,
        records,
      }
      localStorage.setItem(
        'workspace.v1',
        JSON.stringify({
          pages: [{ id: 'p', title: 'Records', blocks: [block] }],
          activePageId: 'p',
        }),
      )
    }, id)
    await page.reload()
    const views = field('Saved view').locator('option')
    page.once('dialog', (d) => d.accept('Edited'))
    await el('.db-toolbar').getByRole('button', { name: 'Rename' }).click()
    await field('Filter by').selectOption({ label: 'Name' })
    await fill(field('Filter value'), 'A')
    await page.reload()
    assert.equal(await field('Name').count(), 1)
    assert.deepEqual(await views.allTextContents(), ['Edited', 'Second'])
    await field('Saved view').selectOption({ label: 'Second' })
    assert.equal(await field('Name').count(), 2)
    await field('Saved view').selectOption({ label: 'Edited' })
    page.once('dialog', (d) => d.accept())
    await button('Delete view').click()
    await page.reload()
    assert.deepEqual(await views.allTextContents(), ['Second'])
    await fill(field('Name').first(), 'X')
    await page.reload()
    assert.deepEqual(
      await field('Name').evaluateAll((rows) => rows.map((r) => r.value)),
      ['X', 'B'],
    )
    page.once('dialog', (d) => d.accept())
    await el('[data-record]').first().getByRole('button').last().click()
    await page.reload()
    assert.deepEqual(
      await field('Name').evaluateAll((rows) => rows.map((r) => r.value)),
      ['B'],
    )
    assert.deepEqual(errors, [])
  }
  await page.evaluate(() => {
    const block = {
      id: 'db',
      type: 'database',
      properties: [{ id: 3, name: 'Rank', type: 'number' }],
      views: [
        { id: 'a', name: 'All' },
        { id: 2, name: 'Numeric' },
      ],
      activeViewId: 'a',
      records: [
        { id: 'r', values: { 3: 9 } },
        { id: 'r2', values: { 3: 4 } },
      ],
    }
    localStorage.setItem(
      'workspace.v1',
      JSON.stringify({
        pages: [{ id: 'p', title: 'Numeric', blocks: [block] }],
        activePageId: 'p',
      }),
    )
  })
  await page.reload()
  await field('Saved view').selectOption({ label: 'Numeric' })
  assert.deepEqual(errors, [])
  await field('Sort by').selectOption({ label: 'Rank' })
  assert.equal(await field('Rank').first().inputValue(), '4')
  await field('Filter by').selectOption({ label: 'Rank' })
  await field('Condition').selectOption({ label: '>' })
  await fill(field('Filter value'), '5')
  await page.reload()
  assert.equal(await field('Rank').count(), 1)
  assert.equal(await field('Rank').inputValue(), '9')
  assert.equal(
    await field('Saved view').locator('option:checked').textContent(),
    'Numeric',
  )
  assert.deepEqual(errors, [])
  console.log(
    'PASS · pages, rename, search, keyboard editing, checklist, grid resize, numeric database, view, sort, filter, reload, mobile navigation, malformed storage record and view isolation, numeric IDs',
  )
} finally {
  await b.close()
}
