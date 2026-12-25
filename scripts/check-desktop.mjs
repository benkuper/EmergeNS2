import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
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
  await page.locator('.save-status time').waitFor()
  await page.getByRole('list', { name: 'Feature availability' }).getByText(/Z3 in Studies|Z3 optimized/).waitFor()
  await page.getByRole('list', { name: 'Feature availability' }).getByText('Polynomial search').waitFor()
  const [submitted] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === '/api/v1/jobs',
    ),
    page.getByRole('button', { name: 'Run', exact: true }).click(),
  ])
  assert.equal(submitted.status(), 202)
  await page.locator('.uplot').first().waitFor()
}

const fixture = (name) => JSON.parse(readFileSync(`fixtures/${name}.json`, 'utf8'))

async function checkJobs(origin) {
  const api = origin + '/api/v1'
  const capabilities = await (await fetch(api + '/capabilities')).json()
  assert.equal(capabilities.durable, true)
  assert.deepEqual(capabilities.nativeSolvers, ['discover', 'pac', 'multi-pac', 'cac', 'polynomial'])
  assert.equal(
    (await fetch(api + '/capabilities', { headers: { Origin: 'https://other.example' } })).status,
    403,
  )
  const spec = fixture('decay')
  const jobs = [
    [spec, (manifest) => assert.equal(manifest.termination, 'horizon')],
    [{ spec, request: { kind: 'steady' } }, (manifest) => assert.equal(manifest.request.kind, 'steady')],
    [
      { solver: fixture('discover-request') },
      (manifest) => assert.equal(manifest.evidence.status, 'witnessFound'),
    ],
    [
      { solver: fixture('polynomial-request') },
      (manifest) => assert.equal(manifest.evidence.status, 'witnessFound'),
    ],
  ]
  for (const [body, verify] of jobs) {
    const submission = await fetch(api + '/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
      body: JSON.stringify(body),
    })
    assert.equal(submission.status, 202, await submission.clone().text())
    const { id } = await submission.json()
    const url = api + '/jobs/' + id
    try {
      for (let attempt = 0; ; attempt++) {
        const status = await (await fetch(url)).json()
        if (status.state === 'completed') break
        assert(['queued', 'running'].includes(status.state), status.reason ?? status.state)
        assert(attempt < 100, 'Lab job timed out')
        await setTimeout(250)
      }
      const result = await fetch(url + '/result')
      assert.equal(result.status, 200)
      verify(await result.json())
    } finally {
      await fetch(url + '/cancel', { method: 'POST' })
      assert.equal((await fetch(url, { method: 'DELETE' })).status, 204)
    }
  }
  console.log('The bundled Lab completed a simulation, a study, a Z3 job, and an msolve job.')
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
      assert.deepEqual(await response.json(), { apiBase: '/api/v1' })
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
  await checkJobs(origin)

  browser = await chromium.launch()
  const page = await browser.newPage({ serviceWorkers: 'block' })
  const externalRequests = []
  const wasmResponses = []
  page.on('response', (response) => {
    if (response.ok() && response.url().endsWith('.wasm')) wasmResponses.push(response)
  })
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === origin) return route.continue()
    externalRequests.push(url.href)
    return route.abort()
  })
  await page.goto(origin + '/workbench/')
  await runExample(page)
  await page.getByRole('button', { name: 'Live run', exact: true }).click()
  await page.getByLabel('Recorded run').locator('option[value="-1"]').waitFor({ state: 'attached' })
  assert(wasmResponses.length > 0, 'The live simulation did not load WebAssembly')
  for (const response of wasmResponses)
    assert.match(response.headers()['content-type'], /^application\/wasm\b/)
  assert.deepEqual(externalRequests, [])
  console.log('The packaged workbench ran its regular and live simulations with loopback traffic only.')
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
