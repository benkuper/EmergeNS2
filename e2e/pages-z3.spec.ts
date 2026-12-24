import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { RunSpec } from '../packages/contracts/types'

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
  await expect(page.getByText('Saved locally')).toBeVisible()
  await expect(page.getByRole('list', { name: 'Feature availability' })).toContainText('Local Z3')
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(false)
  await page.locator('input[accept*=".emergens"]').setInputFiles({
    name: 'two-step-pac.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(spec)),
  })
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
  await expect(result).toContainText('r1 = -3 · r2 = 2')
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
  expect(requests.filter((path) => path.includes('/api/'))).toEqual([])
})
