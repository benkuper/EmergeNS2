import { test, expect } from '@playwright/test'
test.skip(!process.env.LAB_TEST_URL, 'Live lab only')

test('private lab reconnect and deletion', async ({ page }) => {
  await page.route('**/deployment.json', (r) => r.fulfill({ json: { apiBase: '/api/v1' } }))
  let posts = 0
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request()
    if (req.method() === 'POST') posts++
    const response = await route.fetch({
      url: (process.env.LAB_TEST_URL || 'http://127.0.0.1:7300') + new URL(req.url()).pathname,
    })
    await route.fulfill({ response })
  })
  await page.goto('./workbench/')
  const labOptions = page.getByRole('button', { name: 'Lab options', exact: true })
  await labOptions.click()
  await page.getByLabel('Include a second initial condition').check()
  expect(posts).toBe(0)
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.getByText('Reconnect')).toBeVisible()
  await page.reload()
  await labOptions.click()
  await page.getByText('Reconnect').click()
  await expect(page.locator('.uplot')).toBeVisible()
  await page.getByRole('tab', { name: 'Runs', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Runs · 2', exact: true })).toBeVisible()
  expect(posts).toBe(1)
  await page.getByRole('tab', { name: 'Simulation', exact: true }).click()
  if ((await labOptions.getAttribute('aria-expanded')) === 'false') await labOptions.click()
  const deleted = page.waitForResponse((response) => response.request().method() === 'DELETE')
  await page.getByText('Delete lab copy').click()
  expect((await deleted).status()).toBe(204)
  await expect(page.getByText('Reconnect')).toHaveCount(0)
})

test('one click verifies native solver results and falls back when evidence is altered', async ({
  page,
}) => {
  await page.route('**/deployment.json', (r) => r.fulfill({ json: { apiBase: '/api/v1' } }))
  let posts = 0
  let tamper = false
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request()
    const pathname = new URL(req.url()).pathname
    const solver =
      req.method() === 'POST' && pathname.endsWith('/jobs') ? req.postDataJSON().solver : undefined
    if (solver) {
      posts++
      expect(Object.keys(solver).sort()).toEqual(['kind', 'spec'])
      expect(solver.kind).toBe('polynomial')
    }
    const response = await route.fetch({
      url: (process.env.LAB_TEST_URL || 'http://127.0.0.1:7300') + pathname,
    })
    if (tamper && pathname.endsWith('/chunks/evidence') && response.ok()) {
      tamper = false
      await route.fulfill({ status: response.status(), json: {} })
    } else await route.fulfill({ response })
  })
  await page.goto('./workbench/')
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  expect(posts).toBe(0)
  await page.getByRole('button', { name: 'Analyze', exact: true }).click()
  const result = page.getByRole('region', { name: 'Steady-state results' })
  await expect(page.getByText('Native solver and numerical results are ready.')).toBeVisible({
    timeout: 20_000,
  })
  await expect(result).toContainText('1 root found')
  tamper = true
  await page.reload()
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Lab research' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Analyze', exact: true }).click()
  await expect(
    page.getByText(
      /Lab study completed after the native solver search\.|Completed on this device after the lab could not complete the analysis\./,
    ),
  ).toBeVisible({ timeout: 20_000 })
  await expect(result).toContainText('1 root found')
  expect(posts).toBe(2)
})
