import { test, expect } from '@playwright/test'
test('local root search and recovery of evidence', async ({ page }) => {
  await page.goto('./workbench/')
  await expect(page.getByText('Saved locally')).toBeVisible()
  await page.getByText('Studies', { exact: true }).click()
  await page.getByText('Analyze locally').click()
  await expect(page.getByText('Use as starting levels')).toBeVisible()
  await expect(page.getByText(/stable · residual/)).toBeVisible()
  await page.getByText('Use as starting levels').click()
  await page.getByRole('button', { name: 'Model', exact: true }).click()
  expect(Number(await page.getByLabel('Initial A').inputValue())).toBeCloseTo(1.25)
})
