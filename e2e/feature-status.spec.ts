import { test, expect } from '@playwright/test'

test('footer shows browser capabilities and unavailable lab features in the static workbench', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 })
  await page.route('**/deployment.json', (route) => route.fulfill({ json: { apiBase: null } }))
  await page.goto('./workbench/?safe')

  const chips = page.getByRole('list', { name: 'Feature availability' })
  const chip = (name: string) => chips.getByRole('listitem').filter({ hasText: name })
  await expect(chip('Local runs')).toContainText('Available')
  await expect(chip('Local analysis')).toContainText('15 s limit')
  await expect(chip('Spatial grid')).toContainText('2 × 2 Euler')
  await expect(chip('Extension packages')).toContainText('Disabled in safe mode')
  for (const name of ['Lab runs', 'Lab studies', 'msolve jobs']) {
    await expect(chip(name)).toContainText('Unavailable')
  }
  if (process.env.E2E_PAGES_Z3 === '1') await expect(chip('Local Z3')).toContainText('Core discovery')
  else await expect(chip('Z3 jobs')).toContainText('Unavailable')
  await expect(chips).toHaveCSS('justify-content', 'center')
  expect(await chips.evaluate((list) => list.scrollWidth)).toBeLessThanOrEqual(360)
})

test('footer updates when the lab advertises partial support and when the simulation changes', async ({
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

  const chips = page.getByRole('list', { name: 'Feature availability' })
  const chip = (name: string) => chips.getByRole('listitem').filter({ hasText: name })
  await expect(chip('Lab runs')).toContainText('6 h retention')
  await expect(chip('Lab studies')).toContainText('1 of 4')
  await expect(chip('Z3 jobs')).toContainText('1 of 3')
  await expect(chip('msolve jobs')).toContainText('1–8 dynamic species')

  await page.getByLabel('Duration · s').fill('500')
  await expect(chip('Local runs')).toContainText('Output limit exceeded')
  await page.getByLabel('Duration · s').fill('12')
  await expect(chip('Local runs')).toContainText('Available')
  await page.getByLabel('Method').selectOption('ssa')
  await expect(chip('Lab runs')).toContainText('Method unsupported')
  await expect(chip('Spatial grid')).toContainText('Model unsupported')
})
