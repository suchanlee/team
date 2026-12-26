import { chromium } from 'playwright-core'
import { globSync, realpathSync, statSync, existsSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { homedir } from 'node:os'

// Fresh, offline storage per check. Serve only static assets below the reviewed tree.
export async function staticSmoke(dir: string, signal?: AbortSignal) {
  if (!existsSync(join(dir, 'index.html'))) return
  const root = realpathSync(dir)
  const executablePath =
    process.env.CHROME ||
    globSync(
      homedir() +
        '/Library/Caches/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell',
    ).at(-1)
  const browser = await chromium.launch({
    executablePath,
    chromiumSandbox: true,
    timeout: 60000,
  })
  const close = () => {
    void browser.close()
  }
  const timeout = setTimeout(close, 30000)
  signal?.addEventListener('abort', close, { once: true })
  try {
    signal?.throwIfAborted()
    const page = await browser.newPage({
      serviceWorkers: 'block',
      acceptDownloads: false,
    })
    page.setDefaultTimeout(6000)
    const errors = new Set<string>()
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (
        url.origin !== 'http://localhost' ||
        route.request().method() !== 'GET'
      )
        return route.abort()
      try {
        const path = realpathSync(
          resolve(root, '.' + decodeURIComponent(url.pathname)),
        )
        if (
          !path.startsWith(root + sep) ||
          !statSync(path).isFile() ||
          path
            .slice(root.length + 1)
            .split(sep)
            .some((x) => x.startsWith('.'))
        )
          return route.abort()
        return await route.fulfill({ path })
      } catch {
        if (['script', 'stylesheet'].includes(route.request().resourceType()))
          errors.add('Missing asset ' + url.pathname)
        await route.abort()
      }
    })
    await page.routeWebSocket('**/*', (socket) => socket.close())
    page.on('pageerror', (e) => errors.add(e.stack?.slice(0, 550) || e.message))
    await page.goto('http://localhost/index.html')
    let action = 'load index.html'
    const create = page
      .getByRole('button', {
        name: /^(?:[+＋]\s*)?(?:new page|create (?:your first )?page)$/i,
      })
      .first()
    if (await create.isVisible()) {
      await create.click()
      action += ' and create a page'
    }
    await page.evaluate(
      () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        ),
    )
    const missing = await page.evaluate(() =>
      [...document.querySelectorAll('script[src]')].map((x) =>
        x.getAttribute('src'),
      ),
    )
    if (
      missing.length &&
      !(await page.locator('body').innerText()).trim() &&
      !(await page.locator('canvas,svg,input,textarea').count())
    )
      errors.add('Page body empty after loading scripts')
    const passed = errors.size === 0
    return {
      passed,
      results:
        (passed ? 'PASS' : 'FAIL') +
        ' · Browser · ' +
        action +
        '\n' +
        [...errors].join('\n').slice(0, 2000),
    }
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener('abort', close)
    await browser.close()
  }
}
