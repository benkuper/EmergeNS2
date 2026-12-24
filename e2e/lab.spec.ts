import { test, expect } from '@playwright/test'
test.skip(!process.env.LAB_TEST_TOKEN, 'Live lab only')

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
  await page.getByLabel('Run location').selectOption({ label: 'Lab server' })
  await page.getByLabel('Include a second initial condition').check()
  expect(posts).toBe(0)
  await page.getByLabel('Lab token').fill(process.env.LAB_TEST_TOKEN!)
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.getByText('Reconnect')).toBeVisible()
  await page.reload()
  await page.getByLabel('Run location').selectOption({ label: 'Lab server' })
  await page.getByLabel('Lab token').fill(process.env.LAB_TEST_TOKEN!)
  await page.getByText('Reconnect').click()
  await expect(page.locator('.uplot')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Runs · 2', exact: true })).toBeVisible()
  expect(posts).toBe(1)
  await page.getByText('Delete lab copy').click()
  await expect(page.getByText('Reconnect')).toHaveCount(0)
})

test('review native solver input and reconnect to checked evidence', async ({ page }) => {
  await page.route('**/deployment.json', (r) => r.fulfill({ json: { apiBase: '/api/v1' } }))
  let posts = 0
  let tamper = true
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request()
    const pathname = new URL(req.url()).pathname
    if (req.method() === 'POST' && pathname.endsWith('/jobs')) {
      posts++
      const { solver } = req.postDataJSON()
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
  await page.getByText('Private lab tools').click()
  await page.getByRole('button', { name: 'Review msolve job' }).click()
  await expect(page.getByLabel('Research job inputs')).toContainText('polynomial')
  expect(posts).toBe(0)
  await page.getByLabel('Research access token').fill(process.env.LAB_TEST_TOKEN!)
  await page.getByRole('button', { name: 'Submit reviewed research' }).click()
  const research = page.getByRole('region', { name: 'Lab research' })
  await expect(research.getByRole('alert')).toHaveText('Research evidence checksum mismatch', {
    timeout: 15_000,
  })
  await page.reload()
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  await expect(page.getByText('Lab research job saved')).toBeVisible()
  await page.getByLabel('Research access token').fill(process.env.LAB_TEST_TOKEN!)
  await page.getByRole('button', { name: 'Reconnect research job' }).click()
  await expect(page.getByText('Verified research evidence · witnessFound')).toBeVisible()
  const file = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download research evidence' }).click()
  expect((await file).suggestedFilename()).toBe('research-evidence.json')
  expect(posts).toBe(1)
  await page.getByRole('button', { name: 'Delete research job' }).click()
  await expect(page.getByRole('button', { name: 'Reconnect research job' })).toHaveCount(0)
})
