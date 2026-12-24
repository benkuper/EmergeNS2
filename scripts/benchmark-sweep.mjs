import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'
import { specs } from './benchmark-inputs.mjs'

const web = new URL('../apps/web/', import.meta.url)
process.chdir(fileURLToPath(web))
const require = createRequire(new URL('package.json', web))
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href)
const entry = '/sweep-benchmark.mjs'
const module = `
import { mount, unmount, flushSync } from 'svelte'
import { createSweepRunner } from '/src/lib/sweep.ts'
import TracePlot from '/src/lib/TracePlot.svelte'

export async function measure(request, backend, workers, repetitions) {
  const runner = createSweepRunner(workers)
  const { initials, spec } = request
  const width = spec.model.species.length
  const target = document.createElement('div')
  target.style.width = '640px'
  document.body.append(target)
  try {
    const timings = []
    let result
    for (let i = 0; i <= repetitions; i++) {
      const start = performance.now()
      result = await runner.run(request, backend)
      const computed = performance.now()
      const chart = mount(TracePlot, { target, props: {
        data: [initials, initials.map((_, row) => result.values[row * width + width - 1])],
        series: [{ label: 'Endpoint', stroke: '#4d90d9' }],
        label: 'Final concentration (µM)', xLabel: 'Initial concentration (µM)', height: 220,
      } })
      flushSync()
      timings.push({ compute: computed - start, plotted: performance.now() - start })
      await unmount(chart)
    }
    return { timings, fallback: result.fallback, backend: result.backend, values: Array.from(result.values) }
  } finally {
    target.remove()
    runner.close()
  }
}
`
const server = await createServer({
  server: { host: '127.0.0.1', port: 0, hmr: false },
  optimizeDeps: { include: ['uplot'] },
  plugins: [
    {
      name: 'sweep-benchmark',
      resolveId: (id) => (id === entry ? id : undefined),
      load: (id) => (id === entry ? module : undefined),
    },
  ],
})

const repetitions = Number(process.env.EMERGENS_BENCH_REPS ?? 7)
assert.ok(Number.isInteger(repetitions) && repetitions > 0)
const modes = [
  { name: 'Wasm serial', backend: 'wasm', workers: 1 },
  { name: 'Wasm pool', backend: 'wasm', workers: 4 },
  { name: 'WebGPU', backend: 'webgpu', workers: 1 },
]

function stats(timings, key) {
  const sorted = timings
    .slice(1)
    .map((timing) => timing[key])
    .sort((a, b) => a - b)
  const round = (n) => Number(n.toFixed(2))
  const median = (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2
  return {
    cold: round(timings[0][key]),
    median: round(median),
    p95: round(sorted[Math.ceil(sorted.length * 0.95) - 1]),
  }
}

let browser
try {
  await server.listen()
  browser = await chromium.launch({
    channel: 'chromium',
    headless: !process.argv.includes('--headed'),
    args: process.argv.includes('--software')
      ? ['--enable-unsafe-webgpu', '--use-angle=swiftshader']
      : [],
  })
  const page = await browser.newPage({ serviceWorkers: 'block' })
  const origin = server.resolvedUrls.local[0]
  const document = new URL('sweep-benchmark.html', origin).href
  await page.route(document, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
  )
  await page.goto(document)
  const adapter = await page.evaluate(async () => {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' })
    if (!adapter) return null
    const { vendor, architecture, description, isFallbackAdapter } = adapter.info
    return { vendor, architecture, description, isFallbackAdapter }
  })
  console.log({ chromium: browser.version(), adapter, warmRuns: repetitions, units: 'ms' })
  const measure = (request, mode, repetitions) =>
    page.evaluate(
      async ({ request, mode, repetitions, entry }) => {
        const { measure } = await import(entry)
        return measure(request, mode.backend, mode.workers, repetitions)
      },
      { request, mode, repetitions, entry: new URL(entry.slice(1), origin).href },
    )

  const rows = []
  for (const trials of [1, 32, 256, 1024]) {
    const request = {
      spec: specs[0],
      species: 0,
      initials: Array.from({ length: trials }, (_, index) => 0.5 + (9.5 * (index + 1)) / trials),
    }
    let reference
    for (const mode of modes) {
      const result = await measure(request, mode, repetitions)
      if (result.fallback) {
        rows.push({ trials, provider: mode.name, fallback: result.fallback })
        continue
      }
      reference ??= result.values
      assert.equal(result.values.length, reference.length)
      let maxError = 0
      for (const [index, actual] of result.values.entries()) {
        const error = Math.abs(actual - reference[index])
        assert.ok(error <= (mode.backend === 'webgpu' ? 2e-5 : 0) * (1 + Math.abs(reference[index])))
        maxError = Math.max(maxError, error)
      }
      if (mode.backend === 'webgpu') {
        const width = request.spec.model.species.length
        for (const [index, initial] of request.initials.entries()) {
          const mass = result.values.slice(index * width, (index + 1) * width).reduce((a, b) => a + b, 0)
          assert.ok(Math.abs(mass - initial) <= 1e-4 * (1 + initial))
        }
      }
      const plotted = stats(result.timings, 'plotted')
      rows.push({
        trials,
        provider: mode.name,
        cold: plotted.cold,
        warm: plotted.median,
        p95: plotted.p95,
        compute: stats(result.timings, 'compute').median,
        maxError,
      })
    }
  }
  console.table(rows)

  if (rows.some((row) => row.provider === 'WebGPU' && !row.fallback)) {
    const spec = structuredClone(specs[0])
    spec.duration = 0.0245
    spec.model.species[2].fixed = true
    spec.model.species[3].source = 0.2
    spec.model.species[3].sink = 0.04
    spec.model.reactions[0].left = ['S0', 'S0']
    spec.model.reactions[0].rate = 0.1
    const request = { spec, species: 0, initials: [1, 2, 4] }
    const cpu = await measure(request, modes[0], 0)
    const gpu = await measure(request, modes[2], 0)
    assert.equal(gpu.backend, 'webgpu', gpu.fallback)
    gpu.values.forEach((value, i) =>
      assert.ok(Math.abs(value - cpu.values[i]) <= 2e-6 * (1 + cpu.values[i])),
    )
    console.log(
      'Repeated reactants, reverse rates, fixed species, sources, sinks and partial last step agree.',
    )
  }
} finally {
  await browser?.close()
  await server.close()
}
