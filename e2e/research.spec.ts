import { test, expect } from '@playwright/test'
test('local root search and recovery of evidence', async ({ page }) => {
  await page.goto('./workbench/')
  await expect(page.getByText('Saved locally')).toBeVisible()
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  await page.getByText('Analyze locally').click()
  await expect(page.getByText('Use as starting levels')).toBeVisible()
  await expect(page.getByText(/stable · residual/)).toBeVisible()
  await page.getByText('Use as starting levels').click()
  await page.getByRole('tab', { name: 'Model', exact: true }).click()
  expect(Number(await page.getByLabel('Initial A').inputValue())).toBeCloseTo(1.25)
})

test('RACs shows activity calculated from a recorded run', async ({ page }) => {
  await page.goto('./workbench/')
  const racs = page.getByRole('tab', { name: 'RACs', exact: true })
  await racs.click()
  await racs.locator('.dv-default-tab-action').click()
  await expect(racs).toHaveCount(0)
  await page.addInitScript(() => {
    const layout = localStorage.getItem('emergens-workspace-v3-wide')
    if (layout) {
      localStorage.setItem('emergens-workspace-v1-wide', layout)
      localStorage.removeItem('emergens-workspace-v3-wide')
    }
  })
  await page.reload()
  await racs.click()
  await expect(page.getByText('Run a simulation to see which cores become active.')).toBeVisible()
  await page.locator('input[accept=".json,.emergens"]').setInputFiles('fixtures/autocatalysis.json')
  await expect(page.getByLabel('Starting concentration for A')).toHaveValue('2')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.getByRole('tab', { name: 'Results', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await racs.click()
  const pane = page.locator('[data-panel="racs"]')
  await expect(pane.locator('.uplot')).toBeVisible()
  await expect(pane.getByRole('row', { name: /Core 1 A r1 0/ })).toBeVisible()
})
