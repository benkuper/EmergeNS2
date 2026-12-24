import { test, expect } from '@playwright/test'
test('large run survives draft restore', async ({ page }) => {
  await page.goto('./workbench/')
  await expect(page.getByText('Saved locally')).toBeVisible()
  await page.getByRole('tab', { name: 'Generator', exact: true }).click()
  await page.getByLabel('Species count').fill('64')
  await page.getByRole('button', { name: 'Generate', exact: true }).click()
  await page.getByLabel('Steps per sample').fill('1')
  await page.getByLabel('Step · s', { exact: true }).fill('0.001')
  await page.getByLabel('Duration · s').fill('2')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  const plot = page.locator('.uplot')
  await expect(plot).toBeVisible()
  const legend = plot.locator('.u-legend')
  const time = legend.locator('.u-value').first()
  await expect(time).toHaveText('—')
  const geometry = () =>
    legend.evaluate((element) => {
      const bounds = element.getBoundingClientRect()
      return {
        height: bounds.height,
        cells: Array.from(element.querySelectorAll('.u-series, .u-value'), (cell) => {
          const rect = cell.getBoundingClientRect()
          return [rect.left - bounds.left, rect.top - bounds.top, rect.width, rect.height]
        }),
      }
    })
  const idle = await geometry()
  const overlay = plot.locator('.u-over')
  const width = await overlay.evaluate((element) => element.clientWidth)
  await overlay.hover({ position: { x: 8, y: 30 } })
  await expect(time).not.toHaveText('—')
  const firstTime = await time.textContent()
  expect(await geometry()).toEqual(idle)
  await overlay.hover({ position: { x: width - 12, y: 30 } })
  await expect(time).not.toHaveText(firstTime!)
  expect(await geometry()).toEqual(idle)
  await page.getByRole('banner').hover()
  await expect(time).toHaveText('—')
  expect(await geometry()).toEqual(idle)
  const species = legend.locator('.u-series').nth(1)
  await species.locator('th').click()
  await expect(species).toHaveClass(/u-off/)
  await species.locator('th').click()
  await expect(species).not.toHaveClass(/u-off/)
  await expect(page.getByText('Saved locally')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Runs · 1')).toBeVisible()
  await page.getByRole('tab', { name: 'Results', exact: true }).click()
  await page.getByRole('tab', { name: 'Stats', exact: true }).click()
  const summary = page.getByRole('region', { name: 'Run summary' })
  await expect(summary.getByText('Observations', { exact: true })).toBeVisible()
  await expect(summary.getByText('2,001', { exact: true })).toBeVisible()
})
