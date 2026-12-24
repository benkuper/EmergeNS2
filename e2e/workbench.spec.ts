import { test, expect } from '@playwright/test'
test('static shell with no API', async ({ page }) => {
  const requests: string[] = []
  page.on('request', (req) => requests.push(req.url()))
  await page.goto('./')
  await page.getByRole('link', { name: 'Open workbench' }).click()
  await page.waitForURL('**/workbench/')
  await expect(page.getByText('Local only').first()).toBeVisible()
  expect(requests.filter((u) => u.includes('/api/'))).toEqual([])
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(false)
})
