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
  await page.getByRole('button', { name: 'Submit approved inputs' }).click()
  await expect(page.getByText('Reconnect')).toBeVisible()
  await page.reload()
  await page.getByLabel('Run location').selectOption({ label: 'Lab server' })
  await page.getByLabel('Lab token').fill(process.env.LAB_TEST_TOKEN!)
  await page.getByText('Reconnect').click()
  await expect(page.locator('.uplot')).toBeVisible()
  await expect(page.getByText('Runs · 2')).toBeVisible()
  expect(posts).toBe(1)
  await page.getByText('Delete lab copy').click()
  await expect(page.getByText('Reconnect')).toHaveCount(0)
})
