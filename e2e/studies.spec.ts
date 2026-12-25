import { test, expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { writeFileSync, readFileSync } from 'node:fs'
test('grid playback matches CSV, block mean and ensemble', async ({ page }, info) => {
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const tab = (name: string) => page.getByRole('tab', { name, exact: true }).click()
  await tab('Studies')
  await tab('Spatial grid')
  await click('Run local grid')
  const views = page.getByRole('tablist', { name: 'Result views' })
  const graph = views.getByRole('tab', { name: 'Graph' })
  const pacs = views.getByRole('tab', { name: 'PACs' })
  const stats = views.getByRole('tab', { name: 'Stats' })
  await expect(graph).toHaveAttribute('aria-selected', 'true')
  await graph.press('ArrowRight')
  await expect(pacs).toBeFocused()
  await pacs.press('ArrowRight')
  await expect(stats).toBeFocused()
  await expect(page.getByText(/Patch replay/)).toBeVisible()
  await page.getByLabel('Frame').fill('10')
  await tab('Samples')
  const samples = page.getByRole('region', { name: 'Recorded samples' })
  await expect(samples.getByRole('status')).toContainText('1–100')
  await samples.getByRole('button', { name: 'Next samples' }).click()
  await expect(samples.getByRole('status')).toContainText('101–')
  await samples.getByRole('button', { name: 'Previous samples' }).click()
  await expect(samples.getByRole('status')).toContainText('1–100')
  const recipe = page.waitForEvent('download')
  await click('Recipe')
  expect((await recipe).suggestedFilename()).toBe('run.json')
  const save = page.waitForEvent('download')
  await click('Export CSV')
  const line = readFileSync(await (await save).path(), 'utf8').split('\n')[11]
  await tab('Stats')
  await expect(page.getByText('P1 · ' + line.split(',')[3] + ' µM')).toBeVisible()
  await click('Mean of X · Rust Wasm')
  await expect(page.getByText(/Block metric ·/)).toBeVisible()
  const src = info.outputPath('hung.rs'),
    wasm = info.outputPath('hung.wasm')
  writeFileSync(
    src,
    readFileSync('extensions/mean/lib.rs', 'utf8').replace(
      'values.iter().sum::<f64>()/n as f64',
      'loop { core::hint::spin_loop() }',
    ),
  )
  execFileSync('rustc', [
    '--target',
    'wasm32-unknown-unknown',
    '--crate-type=cdylib',
    '--edition=2024',
    '-O',
    '-Awarnings',
    '-C',
    'panic=abort',
    '-C',
    'link-arg=--max-memory=4194304',
    src,
    '-o',
    wasm,
  ])
  await page.locator('input[accept=".wasm"]').setInputFiles(wasm)
  await expect(page.getByText(/Analysis timed out/)).toBeVisible()
  await tab('Studies')
  await tab('Initial conditions')
  await click('Run local series')
  await tab('Runs')
  await expect(page.getByText(/Runs · 4/)).toBeVisible()
  const newest = page.getByRole('tabpanel', { name: 'Runs', exact: true }).locator('.run-row').first()
  await expect(newest).toHaveAccessibleName(/^Run 1\.4 - \d{2}:\d{2}$/)
  await newest.click()
  const inspector = page.getByRole('tabpanel', { name: 'Inspector', exact: true })
  await expect(inspector.getByRole('heading', { name: 'Compared with Run 1.3' })).toBeVisible()
  await expect(inspector.getByText('43 → 44', { exact: true })).toBeVisible()
  await expect(inspector.getByText('5 µM → 10 µM', { exact: true })).toBeVisible()
  await tab('Simulation')
  await page.getByRole('button', { name: 'Gillespie events' }).click()
  await page.getByLabel('Volume · L').fill('1e-16')
  await click('Run')
  await tab('Runs')
  await expect(page.getByText('Runs · 5', { exact: true })).toBeVisible()
  await tab('Stats')
  const summary = page.getByRole('region', { name: 'Run summary' })
  await expect(summary.getByText(/^SSA · Model revision/)).toBeVisible()
  await expect(summary.getByText('Recorded jumps', { exact: true })).toBeVisible()
})
