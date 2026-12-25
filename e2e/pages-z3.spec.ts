import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { RunSpec } from '../packages/contracts/types'

const file = (name: string, spec: RunSpec) => ({
  name,
  mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify(spec)),
})

test('PAC discovery falls back to the exact browser search when Z3 cannot load', async ({ page }) => {
  test.skip(process.env.E2E_PAGES_Z3 !== '1', 'Requires a preview packaged with --z3')
  let blocked = 0
  await page.context().route('**/solvers/*/z3.mjs', (route) => {
    blocked += 1
    return route.abort()
  })
  const { spec }: { spec: RunSpec } = JSON.parse(readFileSync('fixtures/discover-request.json', 'utf8'))
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.locator('input[accept*=".emergens"]').setInputFiles(file('fallback-pac.json', spec))
  await page.getByRole('button', { name: 'PAC', exact: true }).click()
  await expect(page.getByRole('region', { name: 'PAC results' })).toContainText('1 PAC found.')
  await expect(page.getByRole('list', { name: 'Feature availability' })).toContainText('Exact search')
  expect(blocked).toBe(1)
})

test('Pages runs bounded PAC verification locally without downloading Z3 at startup', async ({
  page,
}) => {
  test.skip(process.env.E2E_PAGES_Z3 !== '1', 'Requires a preview packaged with --z3')
  test.setTimeout(60_000)
  const { spec }: { spec: RunSpec } = JSON.parse(readFileSync('fixtures/discover-request.json', 'utf8'))
  // The same support still grows both species when the first reaction is traversed in reverse.
  spec.model.reactions[0] = { id: 'r1', left: ['B'], right: ['A'], rate: 0, reverse: 1 }

  const requests: string[] = []
  page.context().on('request', (request) => requests.push(new URL(request.url()).pathname))
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await expect(page.getByRole('list', { name: 'Feature availability' })).toContainText('Z3 optimized')
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(false)
  await page.locator('input[accept*=".emergens"]').setInputFiles(file('two-step-pac.json', spec))
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  await page.getByLabel('Analysis method').selectOption('cores')
  await page.getByRole('button', { name: /^Analyze(?: locally)?$/ }).click()
  const verify = page.getByRole('button', { name: 'Verify PAC with Z3' })
  await expect(verify).toBeVisible()
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  expect(requests.filter((path) => path.includes('/solvers/'))).toEqual([])

  const bound = page.getByLabel('Z3 flux bound')
  const result = page.getByRole('status', { name: 'Z3 PAC result' })
  await bound.fill('3')
  await verify.click()
  await expect(result).toBeVisible({ timeout: 31_000 })
  await expect(result).toContainText('PAC witness verified')
  const fluxes = result.getByRole('table', { name: 'Witness fluxes' })
  await expect(fluxes.getByRole('row', { name: 'r1 -3' })).toBeVisible()
  await expect(fluxes.getByRole('row', { name: 'r2 2' })).toBeVisible()
  expect(requests).toContainEqual(expect.stringMatching(/\/solvers\/z3-[^/]+\/z3\.wasm$/))

  await bound.fill('2')
  await verify.click()
  await expect(result).toContainText('No PAC witness exists within this bound for this support.')

  const moduleUrl = '**/solvers/*/z3.mjs'
  let releaseModule: () => void
  const holdModule = new Promise<void>((resolve) => {
    releaseModule = resolve
  })
  await page.route(moduleUrl, async (route) => {
    await holdModule
    await route.abort().catch(() => {})
  })
  try {
    await verify.click()
    await page.getByRole('button', { name: 'Cancel Z3 verification' }).click()
    await expect(result).toContainText('Verification cancelled.')
    await expect(verify).toBeEnabled()
  } finally {
    releaseModule!()
    await page.unroute(moduleUrl)
  }
  await bound.fill('3')
  await page.getByLabel('Maximum species plus reactions').fill('4')
  await page.getByRole('button', { name: 'Find cores with Z3' }).click()
  await expect(page.getByRole('status', { name: 'Z3 discovery result' })).toContainText(
    '1 minimal PAC found',
  )
  const cores = page.getByRole('table', { name: 'Cores found with Z3' })
  await expect(cores.getByRole('row', { name: /A \+ B.*r1 -3.*r2 2/ })).toBeVisible()
  expect(requests.filter((path) => path.includes('/api/'))).toEqual([])
})

test('Pages discovers minimal supports and checks joint PACs and exact CAC grids', async ({ page }) => {
  test.skip(process.env.E2E_PAGES_Z3 !== '1', 'Requires a preview packaged with --z3')
  test.setTimeout(60_000)
  const { spec }: { spec: RunSpec } = JSON.parse(readFileSync('fixtures/cac-grid-request.json', 'utf8'))
  const reaction = spec.model.reactions[0]
  reaction.rate = Number(reaction.rate)
  reaction.reverse = Number(reaction.reverse)
  spec.model.species.push({ ...spec.model.species[0], id: 'B', name: 'B' })
  spec.model.reactions.push({ id: 'r2', left: ['B'], right: ['B', 'B'], rate: 1, reverse: 0 })

  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.locator('input[accept*=".emergens"]').setInputFiles(file('grid-cac.json', spec))
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  await page.getByLabel('Analysis method').selectOption('cores')
  await page.getByLabel('Z3 flux bound').fill('1')
  const discover = page.getByRole('button', { name: 'Find cores with Z3' })
  const discovery = page.getByRole('status', { name: 'Z3 discovery result' })
  const limit = page.getByLabel('Maximum cores')
  await limit.fill('1')
  await discover.click()
  await expect(discovery).toContainText('Incomplete search · Result limit reached.')
  await limit.fill('4')
  await discover.click()
  await expect(discovery).toContainText('2 minimal PACs found within these bounds.')

  await page.getByRole('button', { name: 'Verify joint PACs with Z3' }).click()
  const joint = page.getByRole('status', { name: 'Z3 Joint PAC result' })
  await expect(joint.getByRole('row', { name: 'r1 1' })).toBeVisible()
  await expect(joint.getByRole('row', { name: 'r2 1' })).toBeVisible()

  const selector = page.getByLabel('Core for verification')
  const fractional = selector.getByRole('option', { name: /^A · r1 · Z3 discovery/ })
  await selector.selectOption({ label: await fractional.innerText() })
  await page.getByLabel('CAC concentration bound').fill('1')
  const verify = page.getByRole('button', { name: 'Verify CAC with Z3' })
  const result = page.getByRole('status', { name: 'Z3 CAC result' })
  await verify.click()
  await expect(result).toContainText('No CAC witness exists')

  await page.getByLabel('CAC grid denominator').fill('2')
  await verify.click()
  await expect(result).toContainText('CAC witness verified · minimum production 1/20')
  await expect(result.getByRole('row', { name: 'A 1/2' })).toBeVisible()
  await expect(result.getByRole('row', { name: 'r1 1/20' })).toBeVisible()
})

test('Pages finishes a local escape ensemble larger than one Wasm request', async ({ page }) => {
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  await page.getByLabel('Analysis method').selectOption('escape')
  await page.getByLabel('Boundary · µM').fill('0')
  await page.getByLabel('Trials').fill('130')
  await page.getByRole('button', { name: /^Analyze(?: locally)?$/ }).click()
  await expect(page.getByRole('table', { name: 'Escape-time histogram' })).toBeVisible()
  await page.getByText('Trial results', { exact: true }).click()
  const trials = page.getByRole('table', { name: 'Escape trial results' })
  await expect(trials.getByText('Censored', { exact: true })).toHaveCount(130)
  await expect(page.getByRole('button', { name: 'Download evidence', exact: true })).toHaveCount(0)
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.reload()
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  await expect(page.getByLabel('Analysis method')).toHaveValue('escape')
  await expect(page.getByLabel('Trials')).toHaveValue('130')
  await expect(trials.getByText('Censored', { exact: true })).toHaveCount(130)
})

test('cancelling an escape ensemble retains its completed batch counts', async ({ page }) => {
  const spec: RunSpec = JSON.parse(readFileSync('fixtures/decay.json', 'utf8'))
  Object.assign(spec, { duration: 4, step: 0.000025, every: 4000 })
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.locator('input[accept*=".emergens"]').setInputFiles(file('slow-escape.json', spec))
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  await page.getByLabel('Analysis method').selectOption('escape')
  await page.getByLabel('Trials').fill('2048')
  await page.getByRole('button', { name: /^Analyze(?: locally)?$/ }).click()
  await expect(page.getByRole('progressbar', { name: 'Escape trials completed' })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel analysis', exact: true }).click()
  const partial = page.getByRole('status', { name: 'Escape ensemble progress' })
  await expect(partial).toBeVisible()
  await expect(partial.getByRole('progressbar')).toHaveCount(0)
  await expect(partial.getByRole('table', { name: 'Escape-time histogram' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Download evidence', exact: true })).toHaveCount(0)
})
