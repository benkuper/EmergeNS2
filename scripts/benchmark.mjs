import { chromium, firefox, webkit } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { cpus, totalmem, platform, arch } from 'node:os'
import assert from 'node:assert/strict'
import { names, specs } from './benchmark-inputs.mjs'
const native = JSON.parse(
  execFileSync('cargo', ['run', '--locked', '-q', '--release', '-p', 'engine', '--example', 'measure'], {
    input: JSON.stringify(specs),
  }),
)
function stats(t) {
  const [cold, ...warm] = t
  warm.sort((a, b) => a - b)
  const round = (x) => Number(x.toFixed(3))
  return { first: round(cold), median: round((warm[9] + warm[10]) / 2), p95: round(warm[18]) }
}
const report = {
  system: [platform(), arch(), cpus()[0].model, Math.round(totalmem() / 2 ** 30) + ' GiB'],
  rust: execFileSync('rustc', ['-V']).toString().trim(),
  profile: 'release',
  units: 'ms',
  repetitions: 20,
  cases: specs.map((s, i) => ({
    name: names[i],
    seed: s.seed,
    digest: native[i].evidence.digest,
    steps: Math.ceil(s.duration / s.step),
    events: native[i].evidence.events,
    outputBytes: native[i].evidence.samples * (s.model.species.length + 1) * 8,
    native: stats(native[i].timings),
  })),
}
for (const [name, engine] of Object.entries({ chromium, firefox, webkit })) {
  const browser = await engine.launch()
  try {
    const page = await browser.newPage()
    await page.route('http://localhost:4196/**', async (route) => {
      const key = new URL(route.request().url()).pathname.slice(1)
      if (!key) return route.fulfill({ contentType: 'text/html', body: '<html></html>' })
      if (!['web_bindings.js', 'web_bindings_bg.wasm'].includes(key)) return route.abort()
      await route.fulfill({
        contentType: key.endsWith('.js') ? 'text/javascript' : 'application/wasm',
        body: readFileSync('apps/web/src/lib/wasm/' + key),
      })
    })
    await page.goto('http://localhost:4196/')
    const rows = await page.evaluate(async (inputs) => {
      const { default: init, Simulation } = await import('/web_bindings.js')
      await init()
      return inputs.map((s) => {
        const t = []
        let out
        for (let i = 0; i < 21; i++) {
          const run = new Simulation(JSON.stringify(s)),
            before = performance.now()
          while (run.advance(1024) < 1) {}
          t.push(performance.now() - before)
          if (i === 20) out = JSON.parse(run.result())
          run.free()
        }
        return {
          t,
          digest: out.digest,
          events: out.events?.length || 0,
          last: out.values.map((c) => c.at(-1)),
        }
      })
    }, specs)
    rows.forEach((v, i) => {
      const expected = native[i].evidence
      assert.equal(v.digest, expected.digest)
      assert.equal(v.events, expected.events)
      assert.ok(v.last.every((x, j) => Math.abs(x - expected.last[j]) < 1e-8))
      report.cases[i][name] = { version: browser.version(), ...stats(v.t) }
    })
  } finally {
    await browser.close()
  }
}
writeFileSync('docs/review/benchmark.json', JSON.stringify(report, null, 2) + '\n')
console.table(
  report.cases.map((r) =>
    Object.fromEntries(
      ['name', 'native', 'chromium', 'firefox', 'webkit'].map((k) => [k, r[k].median ?? r[k]]),
    ),
  ),
)
