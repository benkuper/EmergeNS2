import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { get } from 'node:http'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout } from 'node:timers/promises'
import { chromium } from '@playwright/test'

const appImage = process.argv[2].endsWith('.AppImage')
const webviewDebugPort = process.platform === 'win32' ? 17890 : null
const app = spawn(resolve(process.argv[2]), [], {
  stdio: ['ignore', 'pipe', 'inherit'],
  detached: appImage,
  env: {
    ...process.env,
    APPIMAGE_EXTRACT_AND_RUN: '1',
    ...(webviewDebugPort && {
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + webviewDebugPort,
    }),
  },
})
const exited = once(app, 'exit')
const lines = createInterface({ input: app.stdout })
const prefix = 'EmergeNS2 workbench: '
const address = new Promise((resolve) => {
  lines.on('line', (line) => {
    console.log(line)
    if (line.startsWith(prefix)) resolve(new URL(line.slice(prefix.length)))
  })
})

async function runExample(page) {
  await page.getByText('Saved locally').first().waitFor()
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await page.locator('.uplot').first().waitFor()
}

let browser
let native
try {
  const timeout = new AbortController()
  const origin = await Promise.race([
    address.then((url) => url.origin),
    exited.then(([code]) => {
      throw Error('Desktop process exited with code ' + code)
    }),
    setTimeout(60_000, undefined, { signal: timeout.signal }).then(() => {
      throw Error('Desktop workbench did not start')
    }),
  ]).finally(() => timeout.abort())
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(origin + '/deployment.json', {
      signal: AbortSignal.timeout(1000),
    }).catch(() => null)
    if (response?.ok) {
      assert.deepEqual(await response.json(), { apiBase: null })
      break
    }
    assert(attempt < 10, 'Desktop workbench did not respond')
    await setTimeout(200)
  }
  assert.equal((await fetch(origin + '/does-not-exist')).status, 404)
  assert.equal((await fetch(origin + '/', { method: 'POST' })).status, 405)
  const foreignHost = await new Promise((resolve, reject) => {
    get(origin, { headers: { Host: 'example.test' } }, (response) => {
      response.resume()
      resolve(response.statusCode)
    }).on('error', reject)
  })
  assert.equal(foreignHost, 421)

  browser = await chromium.launch()
  const page = await browser.newPage({ serviceWorkers: 'block' })
  const externalRequests = []
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === origin) return route.continue()
    externalRequests.push(url.href)
    return route.abort()
  })
  const wasm = page.waitForResponse((response) => response.url().endsWith('.wasm') && response.ok())
  await page.goto(origin + '/workbench/')
  await runExample(page)
  assert.match((await wasm).headers()['content-type'], /^application\/wasm\b/)
  assert.deepEqual(externalRequests, [])
  console.log('The packaged workbench ran a simulation with loopback traffic only.')
  if (webviewDebugPort) {
    native = await chromium.connectOverCDP('http://127.0.0.1:' + webviewDebugPort)
    const [context] = native.contexts()
    await runExample(context.pages()[0] ?? (await context.waitForEvent('page')))
    console.log('The native WebView2 window ran the same simulation.')
  }
} finally {
  await browser?.close()
  await native?.close()
  lines.close()
  if (app.exitCode === null && app.signalCode === null) {
    if (appImage) process.kill(-app.pid)
    else app.kill()
  }
  await exited
}
