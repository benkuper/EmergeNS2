import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { extname } from 'node:path'
import { chromium } from '@playwright/test'
import { unzipSync } from 'fflate'
import { inspect } from '../packages/extension-sdk/loader.js'

const read = (file) => readFileSync('target/preview/' + file)
const verified = new Set()
for (const line of read('SHA256SUMS').toString().trim().split(/\r?\n/)) {
  const [expected, file] = line.split('  ')
  assert(/^[a-z-]+\.zip$/.test(file))
  assert.equal(createHash('sha256').update(read(file)).digest('hex'), expected)
  verified.add(file)
}
const builds = [
  ['emergens-web-preview.zip', '/'],
  ['emergens-subdirectory-preview.zip', '/EmergeNS2/'],
]
assert.deepEqual(verified, new Set(['example.zip', 'review.zip', ...builds.map((b) => b[0])]))
assert.equal((await inspect(read('example.zip'))).manifest.contributions.length, 5)
assert(unzipSync(read('review.zip'))['docs/review/README.md'])
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}
const browser = await chromium.launch()
try {
  const device = 'target/preview/device-review.html'
  writeFileSync(device, unzipSync(read('review.zip'))['device-review.html'])
  const check = await browser.newPage()
  await check.context().setOffline(true)
  await check.goto(pathToFileURL(device).href)
  await check.getByRole('button', { name: 'Run tests' }).click()
  await check.locator('#save:enabled').waitFor({ timeout: 120000 })
  assert.equal(await check.locator('#status').textContent(), 'All cases matched')
  const download = check.waitForEvent('download')
  await check.locator('#save').click()
  const report = JSON.parse(readFileSync(await (await download).path(), 'utf8'))
  assert.equal(report.cases.length, 6)
  assert(report.cases.every((c) => c.matches && c.wasmBytes > 0 && c.p95Ms >= c.medianMs))
  await check.close()
  console.log('Offline device review passed for six cases')
  for (const [file, base] of builds) {
    const site = unzipSync(read(file))
    const page = await browser.newPage({ serviceWorkers: 'block' })
    const origin = 'https://preview.test'
    const unexpected = []
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url())
      const key = url.pathname.slice(base.length) + (url.pathname.endsWith('/') ? 'index.html' : '')
      if (
        url.origin !== origin ||
        !url.pathname.startsWith(base) ||
        !Object.hasOwn(site, key) ||
        route.request().method() !== 'GET'
      ) {
        unexpected.push(url.href)
        return route.abort()
      }
      return route.fulfill({
        contentType: mime[extname(key)] ?? 'application/octet-stream',
        body: Buffer.from(site[key]),
      })
    })
    await page.goto(origin + base)
    await page.getByRole('link', { name: 'Open workbench' }).click()
    await page.waitForURL(origin + base + 'workbench/')
    await page.getByText('Saved locally').first().waitFor()
    await page.getByRole('button', { name: 'Run', exact: true }).click()
    await page.locator('.uplot').first().waitFor()
    assert.deepEqual(unexpected, [])
    console.log(file, 'verified with Chromium', browser.version())
    await page.close()
  }
} finally {
  await browser.close()
}
