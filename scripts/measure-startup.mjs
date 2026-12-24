import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { arch, cpus, platform, totalmem } from 'node:os'
import { performance } from 'node:perf_hooks'
import { chromium } from '@playwright/test'

const [input, output] = process.argv.slice(2)
assert(input, 'Pass the static site root URL, including its trailing slash')
const site = new URL(input)
assert(['http:', 'https:'].includes(site.protocol) && site.pathname.endsWith('/'), 'Invalid site URL')
const workbench = new URL('workbench/', site)
const link = { megabitsPerSecond: 20, latencyMs: 50 }
const browser = await chromium.launch()
const runs = []
try {
  for (let trial = 0; trial < 10; trial++) {
    const context = await browser.newContext({ serviceWorkers: 'block' })
    try {
      const page = await context.newPage()
      const seen = []
      page.on('request', (request) => {
        const url = new URL(request.url())
        if (/^https?:$/.test(url.protocol)) seen.push(url)
      })
      const session = await context.newCDPSession(page)
      await session.send('Network.enable')
      await session.send('Network.setCacheDisabled', { cacheDisabled: true })
      const throughput = (link.megabitsPerSecond * 1_000_000) / 8
      await session.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: link.latencyMs,
        downloadThroughput: throughput,
        uploadThroughput: throughput,
      })
      const start = performance.now()
      const response = await page.goto(workbench.href, { waitUntil: 'domcontentloaded' })
      assert(response?.ok(), 'Could not load the workbench')
      const domReadyMs = Math.round(performance.now() - start)
      await page.getByText('Saved locally').first().waitFor({ timeout: 15_000 })
      const draftReadyMs = Math.round(performance.now() - start)
      await page.getByLabel('Starting concentration for A').waitFor({ timeout: 15_000 })
      await page
        .getByRole('button', { name: 'Run', exact: true })
        .click({ trial: true, timeout: 15_000 })
      const editableMs = Math.round(performance.now() - start)
      const unexpected = seen.filter(
        (url) => url.origin !== site.origin || url.pathname.includes('/api/'),
      )
      assert.deepEqual(
        unexpected.map((url) => url.href),
        [],
      )
      runs.push({ domReadyMs, draftReadyMs, editableMs, requests: seen.length })
    } finally {
      await context.close()
    }
  }
  const elapsed = runs.map((run) => run.editableMs).sort((a, b) => a - b)
  const report = {
    workbench: workbench.href,
    recordedAt: new Date().toISOString(),
    browser: { name: 'Chromium', version: browser.version() },
    host: {
      platform: platform(),
      architecture: arch(),
      cpu: cpus()[0]?.model,
      memoryGiB: Math.round(totalmem() / 2 ** 30),
    },
    link,
    cache: 'Fresh context with HTTP cache disabled and service workers blocked',
    observation:
      'Navigation through saved draft, visible starting concentration and actionable Run control',
    medianMs: (elapsed[4] + elapsed[5]) / 2,
    p95Ms: elapsed[9],
    runs,
  }
  const json = JSON.stringify(report, null, 2) + '\n'
  if (output) writeFileSync(output, json)
  process.stdout.write(json)
} finally {
  await browser.close()
}
