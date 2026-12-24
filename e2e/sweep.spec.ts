import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'

test('Euler sweeps plot and export endpoints with the actual backend and precision', async ({
  page,
}) => {
  await page.goto('./workbench/')
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  await page.getByRole('tab', { name: 'Initial conditions' }).click()
  const sweep = page.getByRole('region', { name: 'Euler sweep' })
  const run = sweep.getByRole('button', { name: 'Run Euler sweep' })
  const exported = async () => {
    const pending = page.waitForEvent('download')
    await sweep.getByRole('button', { name: 'Export sweep JSON' }).click()
    const file = await pending
    expect(file.suggestedFilename()).toBe('euler-sweep.json')
    return JSON.parse(readFileSync(await file.path(), 'utf8'))
  }

  await sweep.getByLabel('Sweep trials').fill('32')
  await run.click()
  await expect(sweep.getByRole('status')).toContainText('32 trials · CPU · f64')
  await expect(sweep.locator('canvas')).toBeVisible()
  const cpu = await exported()
  expect(cpu.initials).toHaveLength(32)
  expect(cpu.initials[0]).toBe(0)
  expect(cpu.initials.at(-1)).toBe(10)
  expect(cpu.values).toHaveLength(32)
  expect(cpu.values.at(-1).reduce((sum: number, x: number) => sum + x, 0)).toBeCloseTo(10, 10)

  await sweep.getByLabel('Compute device').selectOption('webgpu')
  await sweep.getByLabel('Sweep trials').fill('1')
  await sweep.getByLabel('From · µM').fill('1e40')
  await run.click()
  await expect(sweep.getByRole('status')).toContainText(
    'WebGPU fallback (Input is outside the normal f32 range)',
  )
  const fallback = await exported()
  expect(fallback.backend).toBe('wasm')
  expect(fallback.precision).toBe('f64')
  expect(fallback.initials).toEqual([1e40])
  expect(fallback.values[0].every(Number.isFinite)).toBe(true)
})
