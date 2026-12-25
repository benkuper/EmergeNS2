import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import type { RunSpec } from '../packages/contracts/types'

test('PAC search finds a flux above the old cap and distinguishes a proof of absence', async ({ page }) => {
  const { spec }: { spec: RunSpec } = JSON.parse(readFileSync('fixtures/discover-request.json', 'utf8'))
  spec.model.reactions[1].left = Array(13).fill('B')
  spec.model.reactions[1].right = Array(14).fill('A')
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  const input = page.locator('input[accept*=".emergens"]')
  const load = (name: string) => input.setInputFiles({
    name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(spec)),
  })
  const find = page.getByRole('button', { name: 'PAC', exact: true })
  const results = page.getByRole('region', { name: 'PAC results' })
  await load('growing-cycle.json')
  await find.click()
  await expect(results).toContainText('1 PAC found.')
  await expect(results.getByRole('application', { name: 'PAC 1 reaction graph' })).toBeVisible()

  spec.model.reactions[1].right.pop()
  await load('balanced-cycle.json')
  await find.click()
  await expect(results).toContainText('No PAC exists in this model.')
})

test('stopping PAC discovery keeps verified witnesses and reports partial results', async ({ page }) => {
  await page.addInitScript(() => {
    window.Worker = class extends Worker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options)
        if (/(?:research|z3)\.worker/.test(String(url))) {
          this.addEventListener('message', (event) => {
            // Let the real worker send witnesses but hold its completion update until the user can stop.
            if (event.data.done || event.data.out) event.stopImmediatePropagation()
          })
        }
      }
    }
  })
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.locator('input[accept*=".emergens"]').setInputFiles('fixtures/autocatalysis.json')
  await expect(page.getByLabel('Starting concentration for A')).toHaveValue('2.000')
  await page.getByRole('button', { name: 'PAC', exact: true }).click()
  const results = page.getByRole('region', { name: 'PAC results' })
  await expect(results).toContainText('1 verified.')
  await results.getByRole('button', { name: 'Stop PAC search' }).click()
  await expect(results).toContainText('1 PAC found. Search stopped. Results are partial.')
  await expect(results.getByRole('application', { name: 'PAC 1 reaction graph' })).toBeVisible()
})

test('local root search shows the chart, exact concentrations, and stability details', async ({ page }) => {
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  await page.getByRole('button', { name: 'Analyze', exact: true }).click()
  const result = page.getByRole('region', { name: 'Steady-state results' })
  await expect(result).toContainText('1 root found')
  await expect(result.getByText('Stable', { exact: true })).toBeVisible()
  await expect(result.getByRole('figure', { name: 'Steady-state concentration bar graph' })).toBeVisible()
  const tabs = result.getByRole('tablist', { name: 'Steady-state details' })
  await tabs.getByRole('tab', { name: 'Concentrations', exact: true }).click()
  const concentrations = result.getByRole('table', { name: 'Steady-state concentrations' })
  await expect(concentrations.getByText('1.25', { exact: true })).toBeVisible()
  await expect(concentrations.getByRole('row', { name: /Substrate/ })).toContainText(
    'Changes a conserved total',
  )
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
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.reload()
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  await expect(result.getByText('Stable', { exact: true })).toBeVisible()
  await expect(result.getByRole('table', { name: 'Eigenvalues' })).toBeVisible()
  const useLevels = result.getByRole('button', { name: 'Use as starting levels' })
  const run = page.getByRole('button', { name: 'Run', exact: true })
  const runOptions = page.getByLabel('Recorded run').locator('option')
  await page.getByLabel('Duration · s').fill('4')
  await run.click()
  await expect(runOptions).toHaveText(/^Run \d+ - \d{2}:\d{2}$/)
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  await expect(result).not.toContainText('Earlier model snapshot')
  await expect(useLevels).toBeEnabled()
  await useLevels.click()
  await page.getByRole('tab', { name: 'Model', exact: true }).click()
  expect(Number(await page.getByLabel('Starting concentration for A').inputValue())).toBeCloseTo(1.25)
  await run.click()
  await expect(runOptions).toHaveCount(2)
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.reload()
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  await expect(result).toContainText('Earlier model snapshot')
  await expect(useLevels).toBeEnabled()
  await page.getByRole('checkbox', { name: 'Chemostat for A' }).check()
  await expect(useLevels).toBeDisabled()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(useLevels).toBeEnabled()

  await page.locator('input[accept*=".emergens"]').setInputFiles('fixtures/autocatalysis.json')
  await expect(page.getByLabel('Starting concentration for A')).toHaveValue('2.000')
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  await expect(result).toHaveCount(0)
})

test('steady-state buttons show stability before a root is selected', async ({ page }) => {
  const spec: RunSpec = JSON.parse(readFileSync('fixtures/autocatalysis.json', 'utf8'))
  spec.model.species.push({ id: 'B', name: 'B', initial: 1, source: 2, sink: 1, fixed: false })
  spec.model.reactions.push({ id: 'couple', left: ['A'], right: ['A', 'B'], rate: 1, reverse: 0 })
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  const input = page.locator('input[accept*=".emergens"]')
  const studies = page.getByRole('tab', { name: 'Studies', exact: true })
  const analyze = page.getByRole('button', { name: 'Analyze', exact: true })
  const states = page.getByRole('group', { name: 'Steady states' })
  const load = () =>
    input.setInputFiles({
      name: 'autocatalysis.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(spec)),
    })

  await load()
  await expect(page.getByLabel('Starting concentration for A')).toHaveValue('2.000')
  await studies.click()
  await analyze.click()
  const stable = states.getByTitle('Stable', { exact: true })
  const unstable = states.getByTitle('Unstable', { exact: true })
  await expect(stable).toHaveAccessibleDescription('Stable')
  await expect(unstable).toHaveAccessibleDescription('Unstable')
  await expect(stable.locator('svg.lucide-circle-check')).toBeVisible()
  await expect(unstable.getByText('🤪', { exact: true })).toBeVisible()
  await expect(states.getByRole('button', { name: 'All', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  const result = page.getByRole('region', { name: 'Steady-state results' })
  const chart = result.getByRole('figure', { name: 'Steady-state concentration bar graph' })
  const filters = result.getByRole('group', { name: 'Filter steady states by stability' })
  const hideUnstable = filters.getByRole('button', { name: 'Unstable', exact: true })
  const hideStable = filters.getByRole('button', { name: 'Stable', exact: true })
  const hideMarginal = filters.getByRole('button', { name: 'Marginal', exact: true })
  const stripe = chart.getByRole('img', { name: /Substrate.*Moves away from equilibrium/ })
  const label = chart.getByTitle('Substrate · Perturbation moves away', { exact: true })
  await expect(stripe).toHaveCSS('background-image', /repeating-linear-gradient/)
  await expect(stripe).toHaveCSS('background-color', 'rgb(235, 157, 159)')
  const marker = stripe.getByText('🤪', { exact: true })
  await expect(marker).toBeVisible()
  expect((await marker.boundingBox())!.y).toBeLessThan((await stripe.boundingBox())!.y)
  await expect(chart.getByRole('img', { name: /^B .*Moves away from equilibrium/ })).toHaveCount(0)
  await expect(label).toHaveCSS('color', 'rgb(245, 198, 156)')
  await hideUnstable.click()
  await expect(hideUnstable).toHaveAttribute('aria-pressed', 'false')
  await expect(unstable).toHaveCount(0)
  await expect(chart.getByRole('img')).toHaveCount(2)
  await expect(chart.getByRole('img', { name: /^Substrate / })).toHaveCSS(
    'background-color',
    'rgb(166, 227, 161)',
  )
  await expect(stripe).toHaveCount(0)
  await hideUnstable.click()
  await unstable.click()
  await expect(label).toHaveCSS('color', 'rgb(235, 157, 159)')

  const tabs = result.getByRole('tablist', { name: 'Steady-state details' })
  await tabs.getByRole('tab', { name: 'Concentrations', exact: true }).click()
  const table = result.getByRole('table', { name: 'Steady-state concentrations' })
  await expect(table.getByRole('row', { name: /Substrate/ })).toContainText(
    'Moves away from equilibrium',
  )
  await expect(table.getByRole('row', { name: /^B / })).toContainText('Returns to equilibrium')
  await tabs.getByRole('tab', { name: 'Spectrum', exact: true }).click()
  await expect(
    result.getByRole('table', { name: 'Eigenvalues' }).getByText('Growing', { exact: true }),
  ).toBeVisible()
  const components = result.getByRole('table', { name: 'Eigenvector components' })
  await expect(components.getByRole('row', { name: /^A / })).toContainText(
    'Moves away from equilibrium',
  )
  await expect(components.getByRole('row', { name: /^B / })).toContainText('Returns to equilibrium')
  await hideUnstable.click()
  await expect(
    result.getByRole('table', { name: 'Eigenvalues' }).getByText('Growing', { exact: true }),
  ).toHaveCount(0)
  await hideStable.click()
  await expect(result).toContainText('No roots match the stability filters.')

  spec.model.reactions[0].rate *= 1e-10
  spec.model.reactions[0].reverse *= 1e-10
  spec.model.reactions.pop()
  await load()
  await expect(page.getByRole('tab', { name: 'Model', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await studies.click()
  await analyze.click()
  const marginal = states.getByTitle('Marginal', { exact: true })
  await expect(marginal.locator('svg.lucide-circle-minus')).toHaveCount(2)
  await result.getByRole('tab', { name: 'Bar graph', exact: true }).click()
  await expect(chart.getByRole('img', { name: /^Substrate · Root 1 / })).toHaveCSS(
    'background-color',
    'rgb(137, 180, 250)',
  )
  await hideMarginal.click()
  await expect(marginal).toHaveCount(0)
})

test('compare steady states by species and animate between individual roots', async ({ page }) => {
  const spec: RunSpec = JSON.parse(readFileSync('fixtures/conserved-path.json', 'utf8'))
  spec.model.species[0].initial = 0.8
  spec.model.species[1].initial = 0.2
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.locator('input[accept*=".emergens"]').setInputFiles({
    name: 'conserved-roots.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(spec)),
  })
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  await page.getByRole('button', { name: 'Analyze', exact: true }).click()

  const result = page.getByRole('region', { name: 'Steady-state results' })
  const chart = result.getByRole('figure', { name: 'Steady-state concentration bar graph' })
  const states = result.getByRole('group', { name: 'Steady states' })
  const all = states.getByRole('button', { name: 'All', exact: true })
  await expect(result).toContainText('2 roots found')
  await expect(all).toHaveAttribute('aria-pressed', 'true')
  await expect(chart.getByRole('img')).toHaveCount(4)
  await expect(chart.getByRole('img', { name: /^A · Root/ })).toHaveCount(2)
  await expect(chart.getByRole('img', { name: /^A · Root 1 / })).toHaveCSS(
    'background-color',
    'rgb(166, 227, 161)',
  )
  await expect(chart.getByRole('img', { name: /^A · Root 2 / })).toHaveCSS(
    'background-color',
    'rgb(105, 199, 134)',
  )

  const species = result.getByRole('group', { name: 'Visible species' })
  const hideB = species.getByRole('button', { name: 'B', exact: true })
  await hideB.click()
  await expect(hideB).toHaveAttribute('aria-pressed', 'false')
  await expect(chart.getByRole('img', { name: /^B · Root/ })).toHaveCount(0)
  await states.getByRole('button', { name: 'Root 1', exact: true }).click()
  const firstBar = chart.getByRole('img', { name: /^A · Root 1/ })
  await firstBar.evaluate((bar) => {
    bar.addEventListener('transitionrun', (event) => {
      if (event.propertyName === 'height') bar.setAttribute('data-height-animated', 'true')
    })
  })
  await states.getByRole('button', { name: 'Root 2', exact: true }).click()
  const secondBar = chart.getByRole('img', { name: /^A · Root 2/ })
  await expect(secondBar).toHaveAttribute('data-height-animated', 'true')
  await expect(chart.getByRole('img')).toHaveCount(1)

  await hideB.click()
  await all.click()
  await expect(chart.getByRole('img')).toHaveCount(4)
  await result.getByRole('tab', { name: 'Concentrations' }).click()
  const table = result.getByRole('table', { name: 'Steady-state concentrations' })
  await expect(table.getByRole('columnheader', { name: /Root [12]/ })).toHaveCount(2)
  await expect(table.getByRole('row', { name: /^B / })).toBeVisible()
})

test('PACs calculate before a run and RACs share the concentration timeline', async ({ page }) => {
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.locator('input[accept*=".emergens"]').setInputFiles('fixtures/autocatalysis.json')
  await expect(page.getByLabel('Starting concentration for A')).toHaveValue('2.000')
  await page.getByRole('button', { name: 'PAC', exact: true }).click()
  const views = page.getByRole('tablist', { name: 'Result views' })
  const pacs = views.getByRole('tab', { name: 'PACs', exact: true })
  await expect(pacs).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('region', { name: 'PAC results' })).toContainText('1 PAC found.')
  const pacTable = page.getByRole('table', { name: 'Potential autocatalytic cores' })
  await expect(pacTable).toBeHidden()
  await page.getByText('PAC table', { exact: true }).click()
  await expect(pacTable).toContainText('Substrate → 2 Substrate')
  await expect(page.getByRole('tab', { name: 'RACs', exact: true })).toHaveCount(0)

  await page.getByRole('button', { name: 'Run', exact: true }).click()
  const concentrations = page.getByRole('figure', { name: 'Concentration graph' })
  const activity = page.getByRole('figure', { name: 'RAC activity graph' })
  await expect(activity).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Recorded run' })).toHaveValue('0')
  const over = concentrations.locator('.u-over')
  const activityOver = activity.locator('.u-over')
  const box = (await over.boundingBox())!
  const activityBox = (await activityOver.boundingBox())!
  expect(activityBox.x).toBeCloseTo(box.x)
  expect(activityBox.width).toBeCloseTo(box.width)
  const time = (plot: typeof concentrations) => plot.locator('.u-series').first().locator('.u-value')
  await over.hover({ position: { x: box.width / 2, y: 30 } })
  await expect(time(concentrations)).toHaveText('1')
  await expect(time(activity)).toHaveText('1')

  const details = page.getByRole('button', { name: 'Core details' })
  await details.click()
  await expect(page.getByRole('row', { name: /Core 1 A r1 0/ })).toBeVisible()

  await page.mouse.move(box.x + box.width * 0.1, box.y + 30)
  await page.keyboard.down('Shift')
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.5, box.y + 30, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.up('Shift')
  await over.hover({ position: { x: box.width / 2, y: 30 } })
  await expect(time(concentrations)).toHaveText('0.6')
  await expect(time(activity)).toHaveText('0.6')

  const stackedHeight = (await over.boundingBox())!.height
  const racs = page.getByRole('button', { name: 'RAC activity', exact: true })
  await racs.click()
  await expect(activity).toBeHidden()
  await expect(concentrations).toBeVisible()
  await expect.poll(async () => (await over.boundingBox())!.height).toBeGreaterThan(stackedHeight)
  await racs.click()
  await activityOver.hover({ position: { x: box.width / 2, y: 30 } })
  await expect(time(concentrations)).toHaveText('0.6')
  await expect(time(activity)).toHaveText('0.6')

  const speciesTrace = concentrations.getByRole('button', { name: 'Substrate', exact: true })
  const coreTrace = activity.getByRole('button', { name: 'Core 1', exact: true })
  await speciesTrace.click()
  await coreTrace.press('Space')
  await expect(speciesTrace).toHaveAttribute('aria-pressed', 'false')
  await expect(coreTrace).toHaveAttribute('aria-pressed', 'false')
  const start = page.getByLabel('Starting concentration for A')
  await start.fill('3')
  await start.press('Tab')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  const header = page.getByRole('banner')
  const recordedRun = header.getByRole('combobox', { name: 'Recorded run' })
  const latest = header.getByRole('button', { name: 'Return to latest run' })
  await expect(recordedRun.getByRole('option')).toHaveCount(2)
  await expect(recordedRun).toHaveValue('0')
  await expect(speciesTrace).toHaveAttribute('aria-pressed', 'false')
  await expect(coreTrace).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByRole('row', { name: /Core 1 A r1 0/ })).toBeVisible()
  await expect(latest).toHaveCount(0)

  await speciesTrace.click()
  await recordedRun.selectOption('1')
  await expect(speciesTrace).toHaveAttribute('aria-pressed', 'true')
  await expect(coreTrace).toHaveAttribute('aria-pressed', 'false')
  await expect(recordedRun).toHaveClass('historical')
  await views.getByRole('tab', { name: 'Stats' }).click()
  const summary = page.getByRole('region', { name: 'Run summary' })
  await expect(summary).toContainText('Model revision 1')
  await views.getByRole('tab', { name: 'Samples' }).click()
  const samples = page.getByRole('table', { name: 'Recorded sample values' })
  await expect(samples.getByRole('row').nth(1).getByRole('cell')).toHaveText('2')
  await latest.click()
  await expect(recordedRun).toHaveValue('0')
  await expect(samples.getByRole('row').nth(1).getByRole('cell')).toHaveText('3')
  await expect(latest).toHaveCount(0)
  await pacs.click()
  await expect(page.getByRole('region', { name: 'PAC results' })).toContainText('1 PAC found.')
})

test('RAC gradients share time and preserve decade colors in shared and per-core scales', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  const spec = JSON.parse(readFileSync('fixtures/autocatalysis.json', 'utf8')) as RunSpec
  spec.model.species.push({
    ...spec.model.species[0],
    id: 'B',
    name: 'Weak core',
    initial: 0.01,
  })
  spec.model.reactions.push({
    ...spec.model.reactions[0],
    id: 'r2',
    left: ['B'],
    right: ['B', 'B'],
    rate: 0.03,
  })
  for (let i = 3; i <= 8; i++) {
    const id = 'S' + i
    spec.model.species.push({ ...spec.model.species[0], id, name: id, initial: 10 ** -i })
    spec.model.reactions.push({
      ...spec.model.reactions[0],
      id: 'r' + i,
      left: [id],
      right: [id, id],
    })
  }
  await page.locator('input[accept*=".emergens"]').setInputFiles({
    name: 'eight-cores.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(spec)),
  })
  await page.getByRole('button', { name: 'Run', exact: true }).click()

  const concentration = page.getByRole('figure', { name: 'Concentration graph' })
  const activity = page.getByRole('figure', { name: 'RAC activity graph' })
  const gradient = page.getByRole('button', { name: 'Gradient', exact: true })
  const weak = activity.getByRole('button', { name: 'Core 2', exact: true })
  const scale = page.getByRole('switch', { name: 'Per core scale' })
  const palette = page.getByRole('switch', { name: 'Unicolor palette' })
  await gradient.click()
  const concentrationMax = concentration.getByLabel('Y max')
  const fullConcentrationMax = Number(await concentrationMax.inputValue())
  await expect(scale).toHaveAttribute('aria-checked', 'false')
  await expect(weak).toBeVisible()
  const sharedRange = activity.getByRole('group', { name: 'Shared color range' })
  const weakRange = activity.getByRole('group', { name: 'Core 2 color range' })
  const scientificRate = /^\d(?:\.\d+)?e-?\d+$/
  await expect(sharedRange.getByText('1e-4', { exact: true })).toBeVisible()
  await expect(sharedRange.locator('.scale-tick').first()).toHaveText(scientificRate)
  await expect(sharedRange.locator('.scale-tick').last()).toHaveText(scientificRate)
  const over = activity.locator('.u-over')
  const bandColor = (row: number) =>
    activity.locator('canvas').evaluate((canvas: HTMLCanvasElement, row) => {
      const bounds = canvas.parentElement!.querySelector('.u-over')!.getBoundingClientRect()
      const rect = canvas.getBoundingClientRect()
      const ratio = canvas.width / rect.width
      const x = Math.round((bounds.left - rect.left + bounds.width * 0.8) * ratio)
      const y = Math.round((bounds.top - rect.top + bounds.height * ((row + 0.5) / 8)) * ratio)
      return [...canvas.getContext('2d')!.getImageData(x, y, 1, 1).data]
    }, row)
  const weakColor = await bandColor(1)
  expect(weakColor).not.toEqual(await bandColor(0))
  await expect(palette).toHaveAttribute('aria-checked', 'false')
  await palette.press('Space')
  await expect(palette).toHaveAttribute('aria-checked', 'true')
  await expect(sharedRange.locator('.ramp').first()).toHaveCSS(
    'background-image',
    /^linear-gradient\(90deg, rgb\(0, 0, 0\), rgb\(/,
  )
  await expect(sharedRange.getByText('1e-3', { exact: true })).toBeVisible()
  await expect(sharedRange.getByText('1e1', { exact: true })).toBeVisible()
  const unicolorWeak = await bandColor(1)
  const unicolorStrong = await bandColor(0)
  expect(unicolorStrong[0]).toBeGreaterThan(unicolorStrong[2])
  expect(unicolorWeak[2]).toBeGreaterThan(unicolorWeak[0])
  await scale.click()
  await weak.focus()
  await expect(weakRange.locator('.scale-tick')).toHaveText(['0', '1e-3'])
  await expect.poll(() => bandColor(1)).toEqual(unicolorWeak)
  await palette.click()
  await expect(weak.getByTitle('Color range (µM/s)')).toContainText('e-4')
  await expect.poll(() => bandColor(1)).toEqual(weakColor)

  const box = (await over.boundingBox())!
  const concentrationBox = (await concentration.locator('.u-over').boundingBox())!
  expect(box.x).toBeCloseTo(concentrationBox.x)
  expect(box.width).toBeCloseTo(concentrationBox.width)
  await over.hover({ position: { x: box.width / 2, y: box.height * (1.5 / 8) } })
  await expect(weakRange.locator('.scale-tick')).toHaveText(['1e-4', '1e-3'])
  await expect(weak.locator('strong')).toHaveText(scientificRate)
  await page.mouse.move(box.x + box.width * 0.1, box.y + 25)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(box.x + box.width * 0.5, box.y + 25, { steps: 6 })
  await page.mouse.up({ button: 'right' })
  await over.hover({ position: { x: box.width / 2, y: 25 } })
  await expect(activity.locator('.time-reading strong')).toHaveText('0.6')
  await expect(concentration.locator('.u-series').first().locator('.u-value')).toHaveText('0.6')
  await expect(weak.locator('strong')).toContainText('e-4')
  expect(Number(await concentrationMax.inputValue())).toBeLessThan(fullConcentrationMax)

  await weak.press('Space')
  await page.getByRole('button', { name: 'Curves', exact: true }).click()
  await expect(weak).toHaveAttribute('aria-pressed', 'false')
  await gradient.click()
  await palette.click()
  await page.reload()
  await expect(gradient).toHaveAttribute('aria-pressed', 'true')
  await expect(scale).toHaveAttribute('aria-checked', 'true')
  await expect(palette).toHaveAttribute('aria-checked', 'true')
  await expect(weak).toHaveAttribute('aria-pressed', 'false')

  const widthBeforeResize = (await over.boundingBox())!.width
  await page.setViewportSize({ width: 1050, height: 680 })
  await expect.poll(async () => (await over.boundingBox())!.width).toBeLessThan(widthBeforeResize)
  await expect
    .poll(() =>
      activity.locator('canvas').evaluate((canvas) => {
        const viewport = canvas.closest('.gradient-canvas')!.parentElement!.getBoundingClientRect()
        const bounds = canvas.getBoundingClientRect()
        return Math.max(Math.abs(bounds.width - viewport.width), bounds.bottom - viewport.bottom)
      }),
    )
    .toBeLessThanOrEqual(1)
  await over.hover()
  const compact = (await over.boundingBox())!
  await expect(activity.locator('.time-reading strong')).toHaveText('1')
  expect(await over.boundingBox()).toEqual(compact)
})

test('result graph fits the other curve scale when focusing a time interval', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.locator('input[accept*=".emergens"]').setInputFiles('fixtures/autocatalysis.json')
  await page.getByRole('button', { name: 'Run', exact: true }).click()

  const concentrations = page.getByRole('figure', { name: 'Concentration graph' })
  const activity = page.getByRole('figure', { name: 'RAC activity graph' })
  const over = concentrations.locator('.u-over')
  await expect(activity).toBeVisible()
  const min = concentrations.getByLabel('Y min')
  const max = concentrations.getByLabel('Y max')
  const home = concentrations.getByRole('button', { name: 'Reset view' })
  const racMin = activity.getByLabel('Y min')
  const racMax = activity.getByLabel('Y max')
  const activityOver = activity.locator('.u-over')
  const activityMax = await racMax.inputValue()
  await expect(racMin).toHaveValue('0')
  await expect(min).toHaveValue('0')
  await expect(home).toHaveCount(0)
  await min.fill('-2')
  await min.press('Enter')
  await expect(min).toHaveValue('0')
  await max.fill('10')
  await max.press('Enter')
  await expect(home).toBeVisible()
  const drag = async (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    button: 'left' | 'right' = 'left',
    surface = over,
  ) => {
    const box = (await surface.boundingBox())!
    await page.mouse.move(box.x + x1 * box.width, box.y + y1 * box.height)
    await page.mouse.down({ button })
    await page.mouse.move(box.x + x2 * box.width, box.y + y2 * box.height, { steps: 6 })
    await page.mouse.up({ button })
  }
  const expectTime = async (value: string) => {
    const box = (await over.boundingBox())!
    await over.hover({ position: { x: box.width / 2, y: box.height / 2 } })
    for (const graph of [concentrations, activity]) {
      await expect(graph.locator('.u-series').first().locator('.u-value')).toHaveText(value)
    }
  }
  const limits = async () => [Number(await min.inputValue()), Number(await max.inputValue())]
  const dragBound = async (field: typeof min, dy: number) => {
    const box = (await field.boundingBox())!
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x, y + dy, { steps: 6 })
    await page.mouse.up()
  }

  await dragBound(max, -24)
  const [steadyMin, raisedMax] = await limits()
  expect(steadyMin).toBe(0)
  expect(raisedMax).toBeGreaterThan(10)
  await dragBound(min, -24)
  const [raisedMin, steadyMax] = await limits()
  expect(raisedMin).toBeGreaterThan(0)
  expect(steadyMax).toBe(raisedMax)
  await dragBound(min, 72)
  await expect(min).toHaveValue('0')
  await expect(racMax).toHaveValue(activityMax)
  await expectTime('1')
  await max.click()
  await expect(max).toBeFocused()
  await max.fill('10')
  await max.press('Enter')

  await drag(0.2, 0.2, 0.6, 0.7, 'right')
  await expectTime('0.8')
  const [focusMin, focusMax] = await limits()
  expect(focusMin).toBeCloseTo(3, 0)
  expect(focusMax).toBeCloseTo(8, 0)
  const fittedRacMin = await racMin.inputValue()
  const fittedRacMax = await racMax.inputValue()
  expect(Number(fittedRacMin)).toBeGreaterThan(0)
  expect(Number(fittedRacMax)).toBeLessThan(Number(activityMax))

  await drag(0.4, 0.4, 0.6, 0.6)
  await expectTime('0.6')
  const [panMin, panMax] = await limits()
  expect(panMin).toBeGreaterThan(focusMin + 0.5)
  expect(panMax - panMin).toBeCloseTo(focusMax - focusMin, 3)

  await page.mouse.wheel(0, -250)
  await expect
    .poll(async () => {
      const [lower, upper] = await limits()
      return upper - lower
    })
    .toBeLessThan(panMax - panMin)
  await expectTime('0.6')
  await expect(racMin).toHaveValue(fittedRacMin)
  await expect(racMax).toHaveValue(fittedRacMax)

  await over.dblclick()
  await expectTime('1')
  await expect(home).toHaveCount(0)
  await expect(racMin).toHaveValue('0')
  await expect(racMax).toHaveValue(activityMax)

  const fullConcentrationBounds = await limits()
  await drag(0.1, 0.4, 0.5, 0.4, 'right', activityOver)
  await expectTime('0.6')
  const [fittedConcentrationMin, fittedConcentrationMax] = await limits()
  expect(fittedConcentrationMin).toBeGreaterThan(0)
  expect(fittedConcentrationMax).toBeLessThan(fullConcentrationBounds[1])
  await expect(racMin).toHaveValue('0')
  await expect(racMax).toHaveValue(activityMax)
  await activityOver.dblclick()
  expect(await limits()).toEqual(fullConcentrationBounds)

  const canvas = activity.locator('canvas')
  await canvas.evaluate((element: HTMLCanvasElement) => {
    const ctx = element.getContext('2d')!
    const fillText = ctx.fillText.bind(ctx)
    ctx.fillText = (text, x, y, maxWidth) => {
      if (/^[1-9][\d.]*e-\d+$/.test(text)) element.dataset.smallTick = text
      if (maxWidth === undefined) fillText(text, x, y)
      else fillText(text, x, y, maxWidth)
    }
  })
  await racMax.fill('0.000002')
  await racMax.press('Enter')
  await expect(racMax).toHaveValue('2.000e-6')
  await expect(canvas).toHaveAttribute('data-small-tick', /e-[67]$/)
  const racHome = activity.getByRole('button', { name: 'Reset view' })
  await racHome.click()
  await expect(racHome).toHaveCount(0)
})

test('PAC arrows follow signed fluxes and give each reaction local food and waste', async ({ page }) => {
  const spec = JSON.parse(readFileSync('fixtures/autocatalysis.json', 'utf8')) as RunSpec
  for (const [id, name, fixed] of [
    ['B', 'B', false],
    ['C', 'C', false],
    ['F', 'Feedstock', true],
    ['W', 'Byproduct', true],
  ] as const) {
    spec.model.species.push({ ...spec.model.species[0], id, name, fixed })
  }
  spec.model.reactions.push(
    { id: 'r3', left: ['C', 'F'], right: ['B', 'B', 'W'], rate: 1, reverse: 0 },
    { id: 'r2', left: ['C', 'W'], right: ['B', 'F'], rate: 0, reverse: 1 },
  )

  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.locator('input[accept*=".emergens"]').setInputFiles({
    name: 'boundary-pacs.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(spec)),
  })
  await page.getByRole('button', { name: 'PAC', exact: true }).click()
  await expect(page.getByRole('application', { name: 'PAC 1 reaction graph' })).toBeVisible()
  await page.getByRole('combobox', { name: 'Choose a PAC' }).selectOption({ label: 'PAC 2' })
  const graph = page.getByRole('application', { name: 'PAC 2 reaction graph' })
  await expect(graph.locator('canvas').first()).toBeVisible()
  const { nodes, edges, movedJunctionGaps } = await graph.evaluate((element) => {
    type Position = { x: number; y: number }
    type Node = {
      id(): string
      visible(): boolean
      style(key: string): string
      position(): Position
      position(value: Position): void
    }
    type Edge = {
      source(): Node
      target(): Node
      style(key: string): string
      data(key: string): string
      midpoint(): Position
      controlPoints(): Position[] | undefined
    }
    type Network = { nodes(): Node[]; edges(): Edge[]; getElementById(id: string): Node }
    const cy = (element as HTMLElement & { _cyreg: { cy: Network } })._cyreg.cy
    const graphState = {
      nodes: cy.nodes().map((node) => ({
        key: JSON.parse(node.id()).join('/'),
        visible: node.visible(),
        color: node.style('background-color').replace(/,\s*/g, ', '),
        ...node.position(),
      })),
      edges: cy.edges().map((edge) => {
        const junction = edge.data('junction')
        return {
          from: JSON.parse(edge.source().id()).join('/'),
          to: JSON.parse(edge.target().id()).join('/'),
          count: edge.data('outputCount') ?? edge.data('label'),
          arrow: edge.style('mid-target-arrow-shape'),
          arrowScale: parseFloat(edge.style('arrow-scale')),
          line: edge.style('line-style'),
          width: parseFloat(edge.style('width')),
          junction: junction ? JSON.parse(junction).join('/') : undefined,
          midpoint: edge.midpoint(),
          controlPoints: edge.controlPoints()?.length ?? 0,
        }
      }),
    }
    const movable = cy.getElementById(JSON.stringify(['species', 'B']))
    const start = movable.position()
    movable.position({ x: start.x + 30, y: start.y + 20 })
    const movedJunctionGaps = cy
      .edges()
      .filter((edge) => edge.data('junction'))
      .map((edge) => {
        const junction = cy.getElementById(edge.data('junction')).position()
        const midpoint = edge.midpoint()
        return Math.hypot(junction.x - midpoint.x, junction.y - midpoint.y)
      })
    return { ...graphState, movedJunctionGaps }
  })
  const positions = Object.fromEntries(nodes.map((node) => [node.key, node]))
  expect(nodes.filter((node) => node.visible)).toHaveLength(6)
  expect(positions['reaction/r2'].y).toBeLessThan(positions['species/B'].y)
  expect(positions['reaction/r3'].y).toBeGreaterThan(positions['species/C'].y)
  for (const id of ['r2', 'r3']) {
    const reaction = 'reaction/' + id
    const food = 'food/' + id + '/F'
    const waste = 'waste/' + id + '/W'
    for (const node of [positions[food], positions[waste]]) {
      expect(Math.abs(node.y)).toBeGreaterThan(Math.abs(positions[reaction].y))
      expect(Math.sign(node.y)).toBe(Math.sign(positions[reaction].y))
    }
    expect(edges.filter((edge) => edge.from === food || edge.to === food)).toEqual([
      expect.objectContaining({
        from: food,
        to: reaction,
        arrow: 'triangle',
        arrowScale: 1.7,
        line: 'dashed',
        width: 1.25,
      }),
    ])
    expect(edges.filter((edge) => edge.from === waste || edge.to === waste)).toEqual([
      expect.objectContaining({
        from: reaction,
        to: waste,
        arrow: 'triangle',
        arrowScale: 1.7,
        line: 'dashed',
        width: 1.25,
      }),
    ])
  }
  const curves = edges.filter((edge) => edge.line === 'solid')
  expect(curves).toEqual([
    expect.objectContaining({ from: 'species/B', to: 'species/C', junction: 'reaction/r2', count: '' }),
    expect.objectContaining({ from: 'species/C', to: 'species/B', junction: 'reaction/r3', count: '2' }),
  ])
  for (const curve of curves) {
    expect(curve).toMatchObject({ arrow: 'triangle', arrowScale: 1.7, controlPoints: 1 })
    expect(curve.width).toBeGreaterThan(1.25)
    expect(curve.midpoint.x).toBeCloseTo(positions[curve.junction!].x)
    expect(curve.midpoint.y).toBeCloseTo(positions[curve.junction!].y)
  }
  expect(movedJunctionGaps).toHaveLength(2)
  for (const gap of movedJunctionGaps) expect(gap).toBeCloseTo(0)

  const graphHeight = async () => (await graph.boundingBox())!.height
  const fitError = () =>
    graph.evaluate((element) => {
      type Camera = {
        zoom(): number
        elements(): object
        getFitViewport(elements: object, padding: number): { zoom: number }
      }
      const cy = (element as HTMLElement & { _cyreg: { cy: Camera } })._cyreg.cy
      return Math.abs(cy.zoom() - cy.getFitViewport(cy.elements(), 24).zoom)
    })
  const fullHeight = await graphHeight()
  const toggleTable = page.getByText('PAC table', { exact: true })
  await toggleTable.click()
  await expect.poll(graphHeight).toBeLessThan(fullHeight)
  await expect.poll(fitError).toBeLessThan(0.001)
  const table = page.getByRole('table', { name: 'Potential autocatalytic cores' })
  await expect(table.getByRole('columnheader')).toHaveText(['PAC', 'Species', 'Reactions'])
  const row = table.getByRole('row', { name: /^PAC 2/ })
  const reactions = row.getByRole('listitem')
  await expect(reactions).toHaveText([
    'B + Feedstock → C + Byproduct',
    'C + Feedstock → 2 B + Byproduct',
  ])
  const foodLabel = reactions.first().getByTitle('Food')
  const wasteLabel = reactions.first().getByTitle('Waste')
  await expect(foodLabel).toHaveText('Feedstock')
  await expect(wasteLabel).toHaveText('Byproduct')
  await expect(
    row.getByRole('cell', { name: 'B, C', exact: true }).getByText('B', { exact: true }),
  ).toHaveCSS('color', positions['species/B'].color)
  await expect(reactions.first().getByText('B', { exact: true })).toHaveCSS(
    'color',
    positions['species/B'].color,
  )
  await expect(foodLabel).not.toHaveCSS('color', positions['food/r2/F'].color)
  await expect(foodLabel).not.toHaveCSS(
    'color',
    await wasteLabel.evaluate((label) => getComputedStyle(label).color),
  )
  await expect
    .poll(() =>
      reactions.evaluateAll(
        ([first, last]) => first.getBoundingClientRect().top - last.getBoundingClientRect().top,
      ),
    )
    .toBeCloseTo(0)
  await toggleTable.click()
  await expect(table).toBeHidden()
  await expect.poll(graphHeight).toBeCloseTo(fullHeight)
  await expect.poll(fitError).toBeLessThan(0.001)
})

test('completed PAC results survive a reload, saved JSON, and a project archive', async ({
  page,
}, info) => {
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  const input = page.locator('input[accept*=".emergens"]')
  const start = page.getByLabel('Starting concentration for A')
  const result = page.getByRole('region', { name: 'PAC results' })
  const table = result.getByRole('table', { name: 'Potential autocatalytic cores' })
  const showPacs = async () => {
    await page.getByRole('tab', { name: 'Results', exact: true }).click()
    await page.getByRole('tab', { name: 'PACs', exact: true }).click()
  }
  const expectPac = async () => {
    await expect(result).toContainText('1 PAC found.')
    await expect(
      result.getByRole('application', { name: 'PAC 1 reaction graph' }).locator('canvas').first(),
    ).toBeVisible()
    if (!(await table.isVisible())) await result.getByText('PAC table', { exact: true }).click()
    await expect(
      table.getByRole('row', { name: 'PAC 1 A Substrate → 2 Substrate', exact: true }),
    ).toBeVisible()
  }
  const download = async (label: string, name: string) => {
    const pending = page.waitForEvent('download')
    await page.getByRole('button', { name: label, exact: true }).click()
    const path = info.outputPath(name)
    await (await pending).saveAs(path)
    return path
  }

  await input.setInputFiles('fixtures/autocatalysis.json')
  await expect(start).toHaveValue('2.000')
  await page.getByRole('button', { name: 'PAC', exact: true }).click()
  await expectPac()
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.reload()
  await showPacs()
  await expectPac()
  await expect(result).not.toContainText('Earlier model snapshot')

  await start.fill('3')
  await start.press('Tab')
  await expect(result).toContainText('Earlier model snapshot')
  const json = await download('Save JSON', 'pacs.json')
  const archive = await download('Archive', 'pacs.emergens')
  for (const path of [json, archive]) {
    await input.setInputFiles('fixtures/autocatalysis.json')
    await expect(start).toHaveValue('2.000')
    await showPacs()
    await expect(result).toContainText('Use PAC in the header')
    await input.setInputFiles(path)
    await expect(start).toHaveValue('3.000')
    await showPacs()
    await expectPac()
    await expect(result).toContainText('Earlier model snapshot')
  }
})

test('a saved RACs tab reopens in Results', async ({ page }) => {
  await page.goto('./workbench/')
  await page.getByRole('button', { name: 'Reset layout' }).click()
  await page.addInitScript(() => {
    const saved = localStorage.getItem('emergens-workspace-v4-wide')
    if (!saved) return
    const layout = JSON.parse(saved)
    type Group = { id: string; views: string[]; activeView: string }
    type Node = { type: 'leaf'; data: Group } | { type: 'branch'; data: Node[] }
    function activateRacs(node: Node) {
      if (node.type === 'branch') node.data.forEach(activateRacs)
      else if (node.data.views.includes('results')) {
        node.data.views.push('racs')
        node.data.activeView = 'racs'
        layout.activeGroup = node.data.id
      }
    }
    activateRacs(layout.grid.root)
    layout.panels.racs = { id: 'racs', contentComponent: 'racs', title: 'RACs' }
    localStorage.setItem('emergens-workspace-v3-wide', JSON.stringify(layout))
    localStorage.removeItem('emergens-workspace-v4-wide')
  })
  await page.reload()
  await expect(page.getByRole('tab', { name: 'Results', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect(page.getByRole('tab', { name: 'RACs', exact: true })).toHaveCount(0)
  await expect(page.getByRole('tab', { name: 'Studies', exact: true })).toBeVisible()
})

test('edit and inspect a closed two-species path', async ({ page }) => {
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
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
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.reload()
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  await expect(path.getByRole('figure', { name: 'Candidate path' })).toBeVisible()
  await expect(page.getByLabel('Analysis method')).toHaveValue('path')
  await expect(page.getByLabel('Endpoint concentration for A')).toHaveValue('0.25')
  await expect(page.getByLabel('Path intervals')).toHaveValue('64')
})

test('analysis data and actions fit a compact workbench', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 840 })
  await page.goto('./workbench/')
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  await page.getByRole('button', { name: 'Analyze', exact: true }).click()
  const result = page.getByRole('region', { name: 'Steady-state results' })
  await expect(result.getByRole('figure', { name: 'Steady-state concentration bar graph' })).toBeVisible()
  await expect(result.getByRole('button', { name: 'Download evidence' })).toHaveCount(0)
  expect(
    await result.evaluate((element) => element.scrollWidth - element.clientWidth),
  ).toBeLessThanOrEqual(1)
})
