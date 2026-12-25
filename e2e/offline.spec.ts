import { test, expect } from '@playwright/test'
import { createServer } from 'node:http'
import { execFileSync } from 'node:child_process'
test('offline install, reopen, archive and missing extension', async ({ page, browser }, info) => {
  page.context().on('response', (r) => {
    if (r.status() >= 400) console.log(r.status(), r.url())
  })
  page.on('console', (m) => console.log(m.text()))
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const path = info.outputPath('extension.zip')
  execFileSync('node', ['packages/extension-sdk/cli.mjs', 'pack', 'design-kit/examples', path])
  // WebKit's offline emulation rejects navigation before the service worker.
  // Shut down a dedicated origin instead, forwarding its initial static requests.
  const source = new URL('./workbench/', String(info.project.use.baseURL))
  const server = createServer(async (req, res) => {
    const target = new URL(req.url!, source)
    if (target.origin !== source.origin) {
      res.writeHead(403).end()
      return
    }
    const r = await fetch(target)
    res.writeHead(r.status, {
      'content-type': r.headers.get('content-type') || 'application/octet-stream',
    })
    res.end(Buffer.from(await r.arrayBuffer()))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as { port: number }
  try {
    await page.goto('http://127.0.0.1:' + address.port + source.pathname)

    await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
    await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated')
  } finally {
    server.closeAllConnections()
    server.close()
  }
  await page.reload()
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.getByRole('tab', { name: 'Extensions', exact: true }).click()
  await page.locator('input[accept=".zip"]').setInputFiles(path)
  await click('Approve and install')
  await expect(page.getByText('Disable installed package')).toBeVisible()
  await click('Run')
  await expect(page.locator('.uplot')).toBeVisible()
  const wait = page.waitForEvent('download')
  await click('Archive')
  const file = info.outputPath('test.emergens')
  await (await wait).saveAs(file)
  const fresh = await browser.newPage()
  await fresh.goto(source.href)
  await expect(fresh.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await fresh.locator('input[accept*="emergens"]').setInputFiles(file)
  await expect(fresh.getByRole('alert', { name: 'Workbench message' })).toContainText(
    'Missing extension',
  )
  await fresh.getByRole('tab', { name: 'Results', exact: true }).click()
  await expect(fresh.locator('.uplot')).toBeVisible()
  await fresh.close()
  await page.goto(page.url() + '?safe')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.getByRole('tab', { name: 'Extensions', exact: true }).click()
  await expect(page.getByText(/Safe mode/)).toBeVisible()
})
