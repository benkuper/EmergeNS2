import { test, expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { writeFileSync, readFileSync } from 'node:fs'
test('grid playback matches CSV, block mean and ensemble', async ({ page }, info) => {
  await page.goto('./workbench/')
  await expect(page.getByText('Saved locally')).toBeVisible()
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  await click('Run local grid')
  await expect(page.getByText(/Patch replay/)).toBeVisible()
  await page.getByLabel('Frame').fill('10')
  const save = page.waitForEvent('download')
  await click('Export CSV')
  const line = readFileSync(await (await save).path(), 'utf8').split('\n')[11]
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
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  await click('Run local series')
  await expect(page.getByText(/Runs · 4/)).toBeVisible()
  await page.getByLabel('Method').selectOption('ssa')
  await page.getByLabel('Volume · L').fill('1e-16')
  await click('Run')
  await expect(page.getByText(/ssa · seed/)).toBeVisible()
})
