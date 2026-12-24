import { test, expect } from '@playwright/test'
test('local root search and recovery of evidence', async ({ page }) => {
  await page.goto('./workbench/')
  await expect(page.getByText('Saved locally')).toBeVisible()
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  await page.getByRole('button', { name: 'Analyze', exact: true }).click()
  const result = page.getByRole('region', { name: 'Steady-state results' })
  await expect(result.getByText('Stable', { exact: true })).toBeVisible()
  const concentrations = result.getByRole('table', { name: 'Steady-state concentrations' })
  await expect(concentrations.getByRole('cell', { name: '1.25', exact: true })).toBeVisible()
  const tabs = result.getByRole('tablist', { name: 'Steady-state details' })
  await tabs.getByRole('tab', { name: 'Concentrations' }).press('ArrowRight')
  const spectrum = tabs.getByRole('tab', { name: 'Spectrum' })
  await expect(spectrum).toBeFocused()
  const eigenvalues = result.getByRole('table', { name: 'Eigenvalues' })
  await eigenvalues.getByRole('button', { name: 'Mode 1', exact: true }).click()
  await expect(eigenvalues.getByRole('button', { name: 'Mode 1', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(result.getByRole('table', { name: 'Eigenvector components' })).toBeVisible()
  await result.getByRole('button', { name: 'Use as starting levels' }).click()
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
  await page.locator('input[accept*=".emergens"]').setInputFiles('fixtures/autocatalysis.json')
  await expect(page.getByLabel('Starting concentration for A')).toHaveValue('2')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.getByRole('tab', { name: 'Results', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await racs.click()
  const pane = page.locator('[data-panel="racs"]')
  await expect(pane.getByRole('combobox', { name: 'Recorded run' })).toHaveValue('0')
  const plot = pane.locator('.uplot')
  await expect(plot).toBeVisible()
  await expect
    .poll(() =>
      plot.evaluate((element) => element.clientHeight / element.closest('[data-panel]')!.clientHeight),
    )
    .toBeGreaterThan(0.75)
  const details = pane.getByRole('button', { name: 'Core details' })
  const core = pane.getByRole('row', { name: /Core 1 A r1 0/ })
  await expect(core).toBeHidden()
  const plotHeight = () => plot.evaluate((element) => element.clientHeight)
  const expandedHeight = await plotHeight()
  await details.click()
  await expect(core).toBeVisible()
  await expect.poll(plotHeight).toBeLessThan(expandedHeight)
})

test('edit and inspect a closed two-species path', async ({ page }) => {
  await page.goto('./workbench/')
  await expect(page.getByText('Saved locally')).toBeVisible()
  await page.locator('input[accept*=".emergens"]').setInputFiles('fixtures/conserved-path.json')
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  await page.getByLabel('Analysis method').selectOption('path')
  await page.getByLabel('Endpoint concentration for A').fill('0.25')
  await page.getByLabel('Endpoint concentration for B').fill('0.75')
  await page.getByLabel('Path intervals').selectOption('64')
  await page.getByRole('button', { name: 'Analyze', exact: true }).click()
  const path = page.getByRole('region', { name: 'Path result' })
  await expect(path.getByText('Converged', { exact: true })).toBeVisible()
  await expect(path.getByText('Compatibility residual', { exact: true })).toBeVisible()
  await page.getByLabel('Path series').selectOption({ label: 'B' })
  await expect(path.getByRole('figure', { name: 'Candidate path' })).toBeVisible()
})

test('analysis data and actions fit a compact workbench', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 840 })
  await page.goto('./workbench/')
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  await page.getByRole('button', { name: 'Analyze', exact: true }).click()
  const result = page.getByRole('region', { name: 'Steady-state results' })
  await expect(result.getByRole('table', { name: 'Steady-state concentrations' })).toBeVisible()
  await expect(result.getByRole('button', { name: 'Download evidence' })).toBeVisible()
  expect(await result.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
})
