import { readFileSync } from 'node:fs'
import { test, expect } from '@playwright/test'
import type { RunSpec } from '../packages/contracts/types'

test('footer shows available workflows in the static workbench', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 })
  await page.route('**/deployment.json', (route) => route.fulfill({ json: { apiBase: null } }))
  await page.goto('./workbench/?safe')

  const chips = page.getByRole('list', { name: 'Feature availability' })
  const chip = (name: string) => chips.getByRole('listitem').filter({ hasText: name })
  await expect(chip('Simulation')).toContainText('On this device')
  await expect(chip('Steady states')).toContainText('Numerical search')
  await expect(chip('Spatial grid')).toContainText('2 × 2 Euler')
  await expect(chip('Extension packages')).toContainText('Disabled in safe mode')
  await expect(chip('Background runs')).toContainText('Connect a Lab')
  await expect(chips.getByText('PAC', { exact: true }).locator('..')).toContainText(
    process.env.E2E_PAGES_Z3 === '1' ? 'Z3 optimized' : 'Exact search',
  )
  await expect(chips).toHaveCSS('justify-content', 'center')
  expect(await chips.evaluate((list) => list.scrollWidth)).toBeLessThanOrEqual(360)
})

test('footer shows msolve availability for a 16-species model and updates with the simulation', async ({
  page,
}) => {
  await page.route('**/deployment.json', (route) => route.fulfill({ json: { apiBase: '/api/v1' } }))
  await page.route('**/api/v1/capabilities', (route) =>
    route.fulfill({
      json: {
        protocolMajor: 1,
        durable: true,
        methods: ['euler'],
        retentionHours: 6,
        studies: ['steady'],
        nativeSolvers: ['discover', 'polynomial'],
      },
    }),
  )
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  const spec: RunSpec = JSON.parse(readFileSync('fixtures/decay.json', 'utf8'))
  for (let i = 1; i < 16; i++) {
    const id = `X${i}`
    spec.model.species.push({ ...spec.model.species[0], id, name: id })
  }
  await page.locator('input[accept*=".emergens"]').setInputFiles({
    name: 'sixteen-species.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(spec)),
  })
  await expect(page.getByRole('button', { name: 'X15', exact: true })).toBeVisible()

  const chips = page.getByRole('list', { name: 'Feature availability' })
  const chip = (name: string) => chips.getByRole('listitem').filter({ hasText: name })
  await expect(chip('Background runs')).toContainText('6 h retention')
  await expect(chips.getByText('PAC', { exact: true }).locator('..')).toContainText(
    process.env.E2E_PAGES_Z3 === '1' ? 'Z3 optimized' : 'Z3 in Studies',
  )
  await expect(chip('Steady states')).toContainText('Polynomial search')
  await expect(chip('NEP paths')).toContainText('On this device')

  await page.getByLabel('Duration · s').fill('1500')
  await expect(chip('Simulation')).toContainText('Run on Lab')
  await page.getByLabel('Duration · s').fill('2')
  await expect(chip('Simulation')).toContainText('Run on Lab')
  const methods = page.getByRole('group', { name: 'Method', exact: true })
  const methodButtons = methods.getByRole('button')
  await expect(methodButtons).toHaveCount(3)
  const sizes = await methodButtons.evaluateAll((buttons) =>
    buttons.map((button) => {
      const { width, height, top } = button.getBoundingClientRect()
      return { width, height, top }
    }),
  )
  for (const size of sizes) {
    expect(size.width).toBeCloseTo(sizes[0].width, 1)
    expect(size.height).toBeLessThan(32)
    expect(size.top).toBe(sizes[0].top)
  }
  const seed = page.getByLabel('Seed', { exact: true })
  const volume = page.getByLabel('Volume · L', { exact: true })
  await expect(methods.getByRole('button', { name: 'Euler' })).toHaveAttribute('aria-pressed', 'true')
  await expect(seed).toHaveCount(0)
  await expect(volume).toHaveCount(0)
  await methods.getByRole('button', { name: 'Multiplicative noise' }).click()
  await expect(seed).toBeVisible()
  await expect(volume).toHaveCount(0)
  await methods.getByRole('button', { name: 'Gillespie events' }).click()
  await expect(seed).toBeVisible()
  await expect(volume).toBeVisible()
  await expect(page.getByLabel('Observation interval · s', { exact: true })).toBeVisible()
  await expect(chip('Background runs')).toContainText('Method unsupported')
  await expect(chip('Spatial grid')).toContainText('Model unsupported')
  await expect(chip('NEP paths')).toContainText('Model unsupported')
})
