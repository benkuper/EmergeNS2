// Exercise the real draft module in a disposable origin, independently of UI navigation.
import { build } from 'vite'
import { chromium } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const root = fileURLToPath(new URL('../../', import.meta.url))
const output = await build({
  configFile: false,
  root,
  logLevel: 'error',
  resolve: { alias: { '@core': root + 'packages' } },
  build: {
    write: false,
    lib: { entry: root + 'apps/web/src/lib/draft.ts', name: 'drafts', formats: ['iife'] },
  },
})
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  const origin = 'https://draft.test'
  await page.route(origin + '/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
  )
  await page.goto(origin)
  await page.addScriptTag({ content: output[0].output[0].code })
  await page.evaluate(
    async (spec) => {
      spec.model.species = Array.from({ length: 10 }, (_, i) => ({
        ...spec.model.species[0],
        id: 'S' + i,
      }))
      spec.model.reactions = []
      Object.assign(spec, { duration: 8, step: 0.001, every: 1 })
      const t = Array.from({ length: 8001 }, (_, i) => i / 1000)
      window.run = {
        spec,
        t,
        values: spec.model.species.map((_, i) => t.map((v) => Math.exp(-(i + 1) * v))),
        provider: 'browser',
        engine: '1',
        termination: 'horizon',
      }
      await drafts.persist({ revision: 1 }, [run])
      window.dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('emergens-runs-v1')
      window.keys = async () => {
        const list = []
        for await (const key of dir.keys()) list.push(key)
        return list.sort()
      }
      window.save = async () => {
        try {
          await drafts.persist({ revision: 2 }, [run, structuredClone(run)])
          return 'saved'
        } catch (error) {
          return error.message
        }
      }
    },
    JSON.parse(readFileSync(root + 'fixtures/decay.json', 'utf8')),
  )
  const before = await page.evaluate(() => keys())
  assert.equal(before.length, 1)
  async function intact() {
    assert.deepEqual(await page.evaluate(() => keys()), before)
    assert.deepEqual(
      await page.evaluate(async () => {
        const project = await drafts.recover()
        return [project.revision, project.runs.length, project.runs[0].t.length]
      }),
      [1, 1, 8001],
    )
  }
  // Three requests in the same event loop turn must only signal success
  // once the newest snapshot has committed. Count writes before the first
  // caller resolves, without adding a read which would itself take a lock.
  const commits = await page.evaluate(async () => {
    const proto = IDBObjectStore.prototype
    const put = proto.put
    const written = []
    proto.put = function (value, ...args) {
      this.transaction.addEventListener('complete', () => written.push(value.revision))
      return put.call(this, value, ...args)
    }
    try {
      const tasks = [3, 4, 1].map((revision) => drafts.persist({ revision }, [run]))
      await tasks[0]
      const observed = written.slice()
      await Promise.all(tasks)
      return observed
    } finally {
      proto.put = put
    }
  })
  assert.deepEqual(commits, [3, 4, 1])
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: 1024 })
  const full = await page.evaluate(() => save())
  assert.match(full, /storage is full|quota|space/i)
  await cdp.send('Storage.overrideQuotaForOrigin', { origin })
  await intact()

  // Force the second phase to fail after the file was successfully closed.
  const rejected = await page.evaluate(async () => {
    const proto = IDBObjectStore.prototype
    const put = proto.put
    proto.put = () => {
      throw new DOMException('Storage failure', 'QuotaExceededError')
    }
    try {
      return await save()
    } finally {
      proto.put = put
    }
  })
  assert.match(rejected, /storage is full/)
  await intact()
  assert.equal(await page.evaluate(() => save()), 'saved')
  assert.equal(await page.evaluate(async () => (await drafts.recover()).runs.length), 2)
  assert.equal(await page.evaluate(async () => (await keys()).length), 2)
  console.log(
    'Chromium',
    browser.version(),
    'verified OPFS quota exhaustion, IndexedDB rollback and retry',
  )
} finally {
  await browser.close()
}
