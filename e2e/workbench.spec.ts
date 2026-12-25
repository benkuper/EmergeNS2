import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
test('static shell with no API', async ({ page }) => {
  const requests: string[] = []
  page.on('request', (req) => requests.push(req.url()))
  await page.goto('./')
  await page.getByRole('link', { name: 'Open workbench' }).click()
  await page.waitForURL('**/workbench/')
  await expect(page.getByRole('button', { name: 'Run', exact: true })).toBeEnabled()
  await expect(page.getByRole('banner')).toHaveCount(1)
  expect(requests.filter((u) => u.includes('/api/'))).toEqual([])
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(false)
})

test('New starts a fresh local project after confirmation', async ({ page }) => {
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  const header = page.getByRole('banner')
  const newButton = header.getByRole('button', { name: 'New', exact: true })
  await expect(newButton.locator('xpath=following-sibling::*[1]')).toHaveAccessibleName('Open')
  const start = page.getByRole('spinbutton', { name: 'Starting concentration for A' })
  await start.fill('12')
  await page.getByRole('tab', { name: 'Runs', exact: true }).click()
  await header.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.getByText('Runs · 1')).toBeVisible()

  page.once('dialog', (dialog) => dialog.dismiss())
  await newButton.click()
  await expect(start).toHaveValue('12.000')
  await expect(page.getByText('Runs · 1')).toBeVisible()

  page.once('dialog', (dialog) => dialog.accept())
  await newButton.click()
  await expect(start).toHaveValue('0.000')
  await expect(page.getByLabel('Creation rate of A', { exact: true })).toHaveValue('0')
  await expect(page.getByText('No reactions', { exact: true })).toBeVisible()
  await expect(page.getByText('No recorded runs', { exact: true })).toBeVisible()
  await expect(header.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled()
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.reload()
  await expect(page.getByText('No reactions', { exact: true })).toBeVisible()
  await expect(page.getByText('No recorded runs', { exact: true })).toBeVisible()
})

test('dock and restore a panel, then reopen the inspector', async ({ page }) => {
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  const simulator = page.locator('[data-panel="simulation"]')
  const simulationTab = page.getByRole('tab', { name: 'Simulation', exact: true })
  const runTabs = page.locator('.dv-groupview').filter({ has: simulationTab }).getByRole('tab')
  await expect(page.locator('.dv-groupview')).toHaveCount(5)
  await expect(runTabs).toHaveText(['Simulation', 'Runs'])
  await expect(simulationTab).toHaveAttribute('aria-selected', 'true')
  const { x: originalX, width: originalWidth } = (await simulator.boundingBox())!
  const popup = page.locator('.panel-options:popover-open')
  const species = page.getByRole('tab', { name: 'Entities', exact: true })
  await species.locator('.dv-default-tab-action').click()
  await expect(species).toHaveCount(0)
  const modelGroup = page.locator('.dv-groupview').filter({
    has: page.getByRole('tab', { name: 'Model', exact: true }),
  })
  await modelGroup.getByRole('button', { name: 'Add panel' }).click()
  await popup.getByRole('button', { name: 'Entities', exact: true }).click()
  await expect(modelGroup.getByRole('tab', { name: 'Entities', exact: true })).toBeVisible()
  await expect
    .poll(async () => Math.abs((await simulator.boundingBox())!.width - originalWidth))
    .toBeLessThan(4)

  const results = page.getByRole('tab', { name: 'Results', exact: true })
  const inspector = page.getByRole('tab', { name: 'Inspector', exact: true })
  const inspectorGroup = page.locator('.dv-groupview').filter({ has: inspector })
  await results.hover()
  const from = (await results.boundingBox())!
  const to = (await inspector.boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 20 })
  await page.mouse.up()
  await expect(inspectorGroup.getByRole('tab', { name: 'Results', exact: true })).toBeVisible()
  await page.reload()
  await expect(inspectorGroup.getByRole('tab', { name: 'Results', exact: true })).toBeVisible()

  await inspector.click()
  await inspector.locator('.dv-default-tab-action').click()
  await expect(inspector).toHaveCount(0)
  const resultsGroup = page.locator('.dv-groupview').filter({ has: results })
  await resultsGroup.getByRole('button', { name: 'Add panel' }).click()
  await popup.getByRole('button', { name: 'Inspector', exact: true }).click()
  await expect(page.getByLabel('Starting concentration of A')).toBeVisible()
  await page.getByRole('banner').getByRole('button', { name: 'Reset layout' }).click()
  await expect(inspectorGroup.getByRole('tab', { name: 'Results', exact: true })).toHaveCount(0)
  await expect(page.locator('.dv-groupview')).toHaveCount(5)
  await expect(runTabs).toHaveText(['Simulation', 'Runs'])
  await expect(simulationTab).toHaveAttribute('aria-selected', 'true')
  const { x, width } = (await simulator.boundingBox())!
  expect(x + width).toBe(originalX + originalWidth)
})

test('entity rows hide lower-priority columns as the list narrows', async ({ page }) => {
  await page.goto('./workbench/')
  const list = page.locator('.species-list')
  const row = list.locator('[data-delete-id="A"]')
  const label = row.getByRole('button', { name: 'A Substrate' })
  const columns = [
    row.getByRole('button', { name: 'Remove A', exact: true }),
    row.getByRole('button', { name: 'Include A in runs' }),
    row.getByRole('spinbutton', { name: 'Starting concentration for A' }),
    row.getByLabel('Concentration of A', { exact: true }),
    row.getByRole('button', { name: 'Color for A', exact: true }),
  ]
  const startHeading = list.getByText('Start', { exact: true })
  const concentrationHeading = list.getByText('Conc.', { exact: true })

  for (const [width, visible] of [
    [250, 5],
    [230, 4],
    [210, 3],
    [160, 2],
    [120, 1],
    [90, 0],
    [250, 5],
  ]) {
    await list.evaluate((element, width) => (element.style.inlineSize = `${width}px`), width)
    await expect(label).toBeVisible()
    for (const [index, column] of columns.entries()) {
      if (index < visible) await expect(column).toBeVisible()
      else await expect(column).toBeHidden()
    }
    if (visible >= 3) await expect(startHeading).toBeVisible()
    else await expect(startHeading).toBeHidden()
    if (visible >= 4) await expect(concentrationHeading).toBeVisible()
    else await expect(concentrationHeading).toBeHidden()
  }
})

test('species rows edit starts and colors and show recorded concentrations and footer help', async ({
  page,
}) => {
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  const start = page.getByRole('spinbutton', { name: 'Starting concentration for A' })
  const concentration = page.getByLabel('Concentration of A', { exact: true })
  await expect(start).toHaveValue('10.000')
  await expect(concentration).toHaveText('10.000')
  await start.hover()
  await expect(page.locator('.footer-help')).toContainText('Starting concentration of Substrate')
  await start.fill('12.34567')
  await start.press('Enter')
  await expect(start).toHaveValue('12.346')
  await expect(page.getByLabel('Starting concentration of A', { exact: true })).toHaveValue('12.34567')
  await expect(concentration).toHaveText('12.346')

  await page.getByRole('button', { name: 'Color for A', exact: true }).click()
  const hex = page.getByRole('textbox', { name: 'Hex color for A' })
  await expect(hex).toBeVisible()
  await hex.fill('#3377bb')
  await hex.press('Enter')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: 'Color for A', exact: true }).click()
  await expect(hex).toHaveValue('#3377bb')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.locator('.uplot')).toBeVisible()
  await expect(concentration).toHaveText(/^\d+\.\d{3}$/)
  expect(Number(await concentration.textContent())).toBeLessThan(12)
})

test('a long species list scrolls inside its docked panel', async ({ page }) => {
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.getByRole('tab', { name: 'Generation', exact: true }).click()
  await page.getByLabel('Entity count').fill('12')
  await page.getByRole('button', { name: 'Generate', exact: true }).click()

  const species = page.locator('[data-panel="network"]')
  await expect(species.locator('[data-delete-kind="species"]')).toHaveCount(12)
  await expect
    .poll(() =>
      species.evaluate((panel) => {
        const view = panel.closest('.dv-view')!
        return view.scrollHeight - view.clientHeight
      }),
    )
    .toBe(0)
  await species.hover()
  await page.mouse.wheel(0, 320)
  await expect.poll(() => species.evaluate((panel) => panel.scrollTop)).toBeGreaterThan(0)
})

test('compact workspace follows selection into the inspector', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await expect(page.locator('.dv-groupview')).toHaveCount(1)
  await page.getByRole('button', { name: 'Add panel' }).click()
  await page
    .locator('.panel-options:popover-open')
    .getByRole('button', { name: 'Entities', exact: true })
    .click()
  const species = page.getByRole('tabpanel', { name: 'Entities', exact: true })
  await species.getByText('Product', { exact: true }).dblclick()
  const name = species.getByLabel('Entity ID B', { exact: true })
  await name.fill('Temporary')
  await name.press('Escape')
  const product = species.getByRole('button', { name: 'B Product' })
  await expect(product).toBeFocused()
  await product.click()
  const initial = page.getByLabel('Starting concentration of B')
  await initial.fill('4')
  await expect(page.getByText('Revision 2', { exact: true })).toBeVisible()
  await initial.fill('-1')
  await expect(initial).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByText('Revision 2', { exact: true })).toBeVisible()
  await initial.press('Escape')
  await expect(initial).toHaveValue('4')
})

test('build reaction sides by choosing and dragging species', async ({ page }) => {
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  const species = page.getByRole('tabpanel', { name: 'Entities', exact: true })
  const reactions = page.getByRole('tabpanel', { name: 'Reactions', exact: true })
  const reactants = page.getByRole('group', { name: 'Reactants', exact: true })
  const products = page.getByRole('group', { name: 'Products', exact: true })
  const removeProduct = products.getByRole('button', { name: 'Remove Product (B)', exact: true })
  await reactions.getByRole('button', { name: 'A ⇌ B', exact: true }).click()

  const picker = reactants.getByRole('combobox', { name: 'Add entity to reactants' })
  await picker.selectOption({ label: 'Substrate (A)' })
  await expect(picker).toHaveValue('')
  await expect(reactants.getByRole('button', { name: 'Remove Substrate (A)' })).toHaveCount(2)

  await removeProduct.press('Delete')
  await removeProduct.click()
  await expect(products.getByText('Environment')).toBeVisible()
  await species.getByRole('button', { name: 'B Product' }).dragTo(products)
  await expect(removeProduct).toBeVisible()
  await expect(reactions.getByRole('button', { name: 'A + A ⇌ B', exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(products.getByText('Environment')).toBeVisible()
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await expect(removeProduct).toBeVisible()
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.reload()
  await expect(reactions.getByRole('button', { name: 'A + A ⇌ B', exact: true })).toBeVisible()
})

test('Save JSON shortcuts download the project when the picker is unavailable', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'showSaveFilePicker', { value: undefined }),
  )
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  const start = page.getByRole('spinbutton', { name: 'Starting concentration for A' })
  for (const shortcut of ['Control+Alt+s', 'Control+Shift+S']) {
    const saved = page.waitForEvent('download')
    await start.press(shortcut)
    const file = await saved
    expect(file.suggestedFilename()).toBe('project.json')
    const project = JSON.parse(await readFile(await file.path(), 'utf8'))
    expect(project.spec.model.species[0].id).toBe('A')
  }
})

test('Ctrl+Alt+S opens the Save JSON picker while an editor has focus', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', {
      async value({ suggestedName }: { suggestedName: string }) {
        const directory = await navigator.storage.getDirectory()
        return directory.getFileHandle(suggestedName, { create: true })
      },
    })
  })
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.getByRole('spinbutton', { name: 'Starting concentration for A' }).press('Control+Alt+s')
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const directory = await navigator.storage.getDirectory()
        const handle = await directory.getFileHandle('project.json').catch(() => undefined)
        return handle ? (await handle.getFile()).text() : ''
      }),
    )
    .toContain('"id": "A"')
})

test('reaction equations replace custom names from older projects', async ({ page }) => {
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  const spec = JSON.parse(await readFile('fixtures/decay.json', 'utf8'))
  await page.locator('input[accept*=".emergens"]').setInputFiles({
    name: 'named-reaction.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ version: 1, spec, 'ui.reactionNames': { r1: 'Old name' } })),
  })
  const reactions = page.getByRole('tabpanel', { name: 'Reactions', exact: true })
  const inspector = page.getByRole('tabpanel', { name: 'Inspector', exact: true })
  const reaction = reactions.getByRole('button', { name: 'A → ∅', exact: true })
  await reaction.dblclick()
  await reaction.press('F2')
  await expect(reaction).toBeVisible()
  await expect(inspector.getByRole('heading', { name: 'A → ∅' })).toBeVisible()
  await expect(inspector.getByRole('textbox')).toHaveCount(0)
  const saved = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Save JSON', exact: true }).click()
  const project = JSON.parse(await readFile(await (await saved).path(), 'utf8'))
  expect(project).not.toHaveProperty(['ui.reactionNames'])
  expect(project.spec.model.reactions[0].id).toBe('r1')
})

test('delete and redo across the independent managers', async ({ page }) => {
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  const expectManager = (name: string) =>
    expect(page.getByRole('tabpanel', { name, exact: true })).toBeVisible()
  await expectManager('Entities')
  await expectManager('Reactions')
  await page.getByRole('tab', { name: 'Runs', exact: true }).click()
  await expectManager('Runs')

  await page.getByRole('button', { name: 'Run', exact: true }).click()
  const run = page.getByRole('button', { name: /^Run 1 - \d{2}:\d{2}$/ })
  await expect(run).toBeVisible()
  await expect(page.getByLabel('Recorded run').locator('option')).toHaveText(/^Run 1 - \d{2}:\d{2}$/)
  const product = page.getByRole('button', { name: 'B Product' })
  const reaction = page.getByRole('button', { name: 'A ⇌ B', exact: true })
  await product.click()
  await page.getByRole('heading', { name: 'B', exact: true }).getByRole('button').dblclick()
  const name = page.getByLabel('Entity ID B', { exact: true })
  await name.press('Home')
  await name.press('Backspace')
  await expect(name).toHaveValue('B')
  await product.press('Backspace')
  await expect(product).toHaveCount(0)
  await expect(reaction).toHaveCount(0)
  await run.press('Delete')
  await expect(run).toHaveCount(0)

  const undo = page.getByRole('button', { name: 'Undo', exact: true })
  const redo = page.getByRole('button', { name: 'Redo', exact: true })
  await page.keyboard.press('Control+z')
  await expect(run).toBeVisible()
  await expect(product).toHaveCount(0)
  await undo.click()
  await expect(product).toBeVisible()
  await expect(reaction).toBeVisible()
  await redo.click()
  await expect(product).toHaveCount(0)
  await redo.click()
  await expect(run).toHaveCount(0)

  await undo.click()
  await undo.click()
  const reactions = page.getByRole('tabpanel', { name: 'Reactions', exact: true })
  await reactions.getByRole('button', { name: 'Remove A ⇌ B', exact: true }).click()
  await expect(reaction).toHaveCount(0)
  await expect(redo).toBeDisabled()
  await undo.click()
  await expect(reaction).toBeVisible()
})

test('Shift-click selects contiguous rows and deletes the range in one edit', async ({ page }) => {
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  const species = page.getByRole('tabpanel', { name: 'Entities', exact: true })
  const reactions = page.getByRole('tabpanel', { name: 'Reactions', exact: true })
  const runs = page.getByRole('tabpanel', { name: 'Runs', exact: true })
  const row = (id: string) => page.locator('[data-delete-id="' + id + '"] > .row')
  const run = page.getByRole('button', { name: 'Run', exact: true })
  const undo = page.getByRole('button', { name: 'Undo', exact: true })

  await species.getByRole('button', { name: 'Add entity' }).click()
  await species.getByRole('button', { name: 'Add entity' }).click()
  await row('A').click()
  await row('S4').click({ modifiers: ['Shift'] })
  await expect(species.locator('.row[aria-pressed=true]')).toHaveCount(4)
  await row('B').click({ modifiers: ['Shift'] })
  await expect(species.locator('.row[aria-pressed=true]')).toHaveCount(2)
  await row('S4').click()
  await row('B').click({ modifiers: ['Shift'] })
  await expect(species.locator('.row[aria-pressed=true]')).toHaveCount(3)
  await expect(row('S3')).toHaveAttribute('aria-pressed', 'true')
  await expect(row('A')).toHaveAttribute('aria-pressed', 'false')
  await row('B').press('Delete')
  await expect(species.locator('.species-row[data-delete-id]')).toHaveCount(1)
  await undo.click()
  await expect(species.locator('.species-row[data-delete-id]')).toHaveCount(4)

  await reactions.getByRole('button', { name: 'Add reaction' }).click()
  await reactions.getByRole('button', { name: 'Add reaction' }).click()
  await row('r3').click()
  await row('r1').click({ modifiers: ['Shift'] })
  await expect(reactions.locator('.row[aria-pressed=true]')).toHaveCount(3)
  await row('r1').press('Delete')
  await expect(reactions.getByText('No reactions')).toBeVisible()
  await undo.click()
  await expect(reactions.locator('.reaction-row')).toHaveCount(3)

  await page.getByRole('tab', { name: 'Runs', exact: true }).click()
  for (let i = 1; i <= 3; i++) {
    await run.click()
    await expect(runs.locator('.run-row')).toHaveCount(i)
  }
  const runNames = runs.locator('.run-row b')
  const earliest = await runNames.last().innerText()
  const runLabels = [`${earliest}.3`, `${earliest}.2`, earliest]
  await expect(runNames).toHaveText(runLabels)
  await runs.locator('.run-row').first().click()
  const inspector = page.getByRole('tabpanel', { name: 'Inspector', exact: true })
  await expect(inspector.getByRole('heading', { name: `Compared with ${earliest}.2` })).toBeVisible()
  await expect(inspector.getByText('Same model and run settings.')).toBeVisible()
  await runs
    .locator('.run-row')
    .last()
    .click({ modifiers: ['Shift'] })
  await expect(runs.getByRole('button', { pressed: true })).toHaveCount(3)
  await runs.locator('.run-row').last().press('Delete')
  await expect(runs.getByText('No recorded runs')).toBeVisible()
  await undo.click()
  await expect(runNames).toHaveText(runLabels)

  await row('A').click()
  await page.getByRole('tab', { name: 'Model', exact: true }).click()
  await page.getByRole('tab', { name: 'Scheduled feeds', exact: true }).click()
  const addFeed = page.getByRole('button', { name: 'Add pulse', exact: true })
  const feeds = page.locator('[data-delete-kind="feed"] > .row')
  for (let i = 0; i < 3; i++) await addFeed.click()
  await feeds.first().click()
  await feeds.last().click({ modifiers: ['Shift'] })
  await expect(page.locator('[data-delete-kind="feed"] > [aria-pressed=true]')).toHaveCount(3)
  await feeds.last().press('Delete')
  await expect(feeds).toHaveCount(0)
  await undo.click()
  await expect(feeds).toHaveCount(3)
})

test('select all follows the active entity or reaction selection and preserves text selection', async ({
  page,
}) => {
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  const species = page.getByRole('tabpanel', { name: 'Entities', exact: true })
  const reactions = page.getByRole('tabpanel', { name: 'Reactions', exact: true })
  const inspector = page.getByRole('tabpanel', { name: 'Inspector', exact: true })
  const row = (id: string) => page.locator(`[data-delete-id="${id}"] > .row`)

  await species.getByRole('button', { name: 'Add entity' }).click()
  await row('A').click()
  const description = inspector.getByRole('textbox', { name: 'Description A' })
  await description.fill('Text to select')
  await description.press('ControlOrMeta+a')
  await expect(description).toHaveJSProperty('selectionStart', 0)
  await expect(description).toHaveJSProperty('selectionEnd', 14)
  await expect(species.locator('.row[aria-pressed=true]')).toHaveCount(1)

  await row('A').click()
  await row('A').press('ControlOrMeta+a')
  await expect(species.locator('.row[aria-pressed=true]')).toHaveCount(3)
  await expect(inspector.getByRole('heading', { name: '3 entities' })).toBeVisible()

  await reactions.getByRole('button', { name: 'Add reaction' }).click()
  await reactions.getByRole('button', { name: 'Add reaction' }).click()
  await row('r2').click()
  await row('r2').press('ControlOrMeta+a')
  await expect(reactions.locator('.row[aria-pressed=true]')).toHaveCount(3)
  await expect(species.locator('.row[aria-pressed=true]')).toHaveCount(0)
  await expect(inspector.getByRole('heading', { name: '3 reactions' })).toBeVisible()
})

test('one inspector applies mixed entity and reaction fields to the full selection', async ({
  page,
}) => {
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  const inspector = page.getByRole('tabpanel', { name: 'Inspector', exact: true })
  const row = (id: string) => page.locator(`[data-delete-id="${id}"] > .row`)

  await inspector.getByRole('textbox', { name: 'Description A' }).fill('Substrate')
  await inspector.getByRole('checkbox', { name: 'Chemostat for A' }).check()
  await row('B').click({ modifiers: ['ControlOrMeta'] })
  await expect(inspector.getByRole('heading', { name: '2 entities' })).toBeVisible()
  const initial = inspector.getByRole('spinbutton', { name: 'Starting concentration', exact: true })
  await expect(initial).toHaveAttribute('placeholder', '-')
  await initial.fill('7')
  await initial.press('Tab')
  for (const id of ['A', 'B']) {
    await expect(page.getByRole('spinbutton', { name: 'Starting concentration for ' + id })).toHaveValue(
      '7.000',
    )
  }
  const description = inspector.getByRole('textbox', { name: 'Description', exact: true })
  await expect(description).toHaveAttribute('placeholder', '-')
  await description.fill('Shared description')
  await description.press('Tab')
  const chemostat = inspector.getByRole('checkbox', { name: 'Chemostat', exact: true })
  await expect(chemostat).toHaveJSProperty('indeterminate', true)
  await chemostat.check()
  const color = inspector.getByRole('button', { name: 'Color for selected entities' })
  await expect(color).toHaveAccessibleDescription('Colors differ')
  await color.click()
  await page.getByRole('button', { name: '#89b4fa' }).click()
  await expect(color).toHaveCSS('color', 'rgb(137, 180, 250)')
  for (const id of ['A', 'B']) {
    await row(id).click()
    await expect(inspector.getByRole('textbox', { name: 'Description ' + id })).toHaveValue(
      'Shared description',
    )
    await expect(inspector.getByRole('checkbox', { name: 'Chemostat for ' + id })).toBeChecked()
    await expect(page.getByRole('button', { name: 'Color for ' + id, exact: true })).toHaveCSS(
      'color',
      'rgb(137, 180, 250)',
    )
  }

  await page.getByRole('button', { name: 'Add reaction' }).click()
  await inspector.getByRole('combobox', { name: 'Add entity to products' }).selectOption('A')
  await row('r1').click({ modifiers: ['Shift'] })
  await expect(inspector.getByRole('heading', { name: '2 reactions' })).toBeVisible()
  const rate = inspector.getByRole('spinbutton', { name: 'Association rate', exact: true })
  await expect(rate).toHaveAttribute('placeholder', '-')
  await rate.fill('0.8')
  const products = inspector.getByRole('group', { name: 'Products' })
  await expect(products.getByLabel('Values differ', { exact: true })).toHaveText('-')
  await products.getByRole('combobox').selectOption('A')
  for (const id of ['r1', 'r2']) {
    await row(id).click()
    await expect(rate).toHaveValue('0.8')
    await expect(products.getByRole('listitem')).toHaveCount(1)
    await expect(products.getByRole('listitem')).toContainText('Substrate (A)')
  }
})

test('run inclusion persists and filters recipes while preserving the editable model', async ({
  page,
}) => {
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  const inspector = page.getByRole('tabpanel', { name: 'Inspector', exact: true })
  const item = (id: string) => page.locator(`[data-delete-id="${id}"]`)
  const toggle = (id: string) => item(id).getByRole('button', { name: /^Include / })
  const run = page.getByRole('button', { name: 'Run', exact: true })
  const recipe = async () => {
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Recipe', exact: true }).click()
    return JSON.parse(await readFile(await (await download).path(), 'utf8')).model
  }

  await page.getByRole('button', { name: 'Add reaction' }).click()
  await item('r1').locator('.row').click()
  await inspector.getByRole('button', { name: 'Include A ⇌ B in runs' }).click()
  await expect(toggle('r1')).toHaveAttribute('aria-pressed', 'false')
  await item('r2')
    .locator('.row')
    .click({ modifiers: ['ControlOrMeta'] })
  const group = inspector.getByRole('button', { name: 'Include selected reactions in runs' })
  await expect(group).toHaveAttribute('aria-pressed', 'mixed')
  await group.click()
  await expect(toggle('r1')).toHaveAttribute('aria-pressed', 'true')
  await group.click()
  await expect(toggle('r2')).toHaveAttribute('aria-pressed', 'false')
  await toggle('r2').click()

  await toggle('B').click()
  for (const id of ['B', 'r2']) {
    const label = item(id).locator('.row b')
    await expect(label).toHaveCSS('color', 'rgb(174, 185, 196)')
    await expect(label).toHaveCSS('font-weight', '400')
  }
  await item('r2').locator('.row').click()
  const inspectorToggle = inspector.getByRole('button', { name: 'Include A → B in runs' })
  await expect(toggle('r2')).toHaveCSS('color', 'rgb(250, 179, 135)')
  await expect(inspectorToggle).toHaveCSS('color', 'rgb(250, 179, 135)')
  await inspectorToggle.click()
  await expect(toggle('r2')).toHaveCSS('color', 'rgb(235, 157, 159)')
  await toggle('r2').click()
  await expect(inspectorToggle).toHaveCSS('color', 'rgb(250, 179, 135)')
  await toggle('A').click()
  await run.click()
  await expect(page.getByRole('alert', { name: 'Workbench message' })).toContainText(
    'Include at least one entity',
  )
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await page.getByRole('tab', { name: 'Runs', exact: true }).click()
  await run.click()
  await expect(page.getByText('Runs · 1')).toBeVisible()
  const firstModel = await recipe()
  expect(firstModel.species.map(({ id }: { id: string }) => id)).toEqual(['A'])
  expect(firstModel.reactions).toEqual([])

  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.reload()
  await expect(toggle('B')).toHaveAttribute('aria-pressed', 'false')
  await expect(toggle('r1')).toHaveAttribute('aria-pressed', 'false')
  await toggle('B').click()
  await run.click()
  await expect(page.getByText('Runs · 2')).toBeVisible()
  const secondModel = await recipe()
  expect(secondModel.species.map(({ id }: { id: string }) => id)).toEqual(['A', 'B'])
  expect(secondModel.reactions.map(({ id }: { id: string }) => id)).toEqual(['r2'])
})

test('species IDs and item names survive draft and archive restore', async ({ page }, info) => {
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  const species = page.getByRole('tabpanel', { name: 'Entities', exact: true })
  const reactions = page.getByRole('tabpanel', { name: 'Reactions', exact: true })
  const runs = page.getByRole('tabpanel', { name: 'Runs', exact: true })
  const inspector = page.getByRole('tabpanel', { name: 'Inspector', exact: true })
  const model = page.getByRole('tabpanel', { name: 'Model', exact: true })
  const rename = async (label: ReturnType<typeof page.getByText>, field: string, value: string) => {
    await label.dblclick()
    const input = page.getByRole('textbox', { name: field, exact: true })
    await expect(input).toBeFocused()
    await input.fill(value)
    await input.press('Enter')
  }

  const description = inspector.getByRole('textbox', { name: 'Description A' })
  await expect(description).toHaveValue('')
  await description.fill('Starting material')
  await description.press('Tab')
  const color = species.getByRole('button', { name: 'Color for A', exact: true })
  await color.click()
  const hex = page.getByRole('textbox', { name: 'Hex color for A' })
  await hex.fill('#3377bb')
  await hex.press('Enter')
  const substrate = species.getByRole('button', { name: 'A Substrate', exact: true })
  const alert = page.getByRole('alert', { name: 'Workbench message' })
  for (const id of ['B', 'r1']) {
    await rename(substrate, 'Entity ID A', id)
    await expect(alert).toContainText('The ID ' + id + ' is already in use.')
  }
  await rename(substrate, 'Entity ID A', 'a space')
  await expect(alert).toContainText('An entity ID must start with a letter')
  await rename(substrate, 'Entity ID A', 'Feedstock')
  await expect(inspector.getByRole('heading', { name: 'Feedstock' })).toBeVisible()
  await expect(inspector.getByRole('textbox', { name: 'Description Feedstock' })).toHaveValue(
    'Starting material',
  )
  await expect(species.getByText('Starting material')).toBeVisible()
  await species.getByRole('button', { name: 'Color for Feedstock' }).click()
  await expect(page.getByRole('textbox', { name: 'Hex color for Feedstock' })).toHaveValue('#3377bb')
  await page.keyboard.press('Escape')

  const reaction = reactions.getByRole('button', { name: 'Feedstock ⇌ B', exact: true })
  await reaction.click()
  await expect(inspector.getByRole('heading', { name: 'Feedstock ⇌ B' })).toBeVisible()

  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await page.getByRole('tab', { name: 'Runs', exact: true }).click()
  await rename(runs.locator('.run-row b'), 'Name run 1', 'Baseline')
  await expect(inspector.getByRole('heading', { name: 'Baseline' })).toBeVisible()
  const runOptions = page.getByLabel('Recorded run').locator('option')
  const recordedRun = runOptions.last()
  await expect(recordedRun).toHaveText(/^Baseline - \d{2}:\d{2}$/)
  const baselineLabel = (await recordedRun.innerText()).trim()
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(runOptions.first()).toHaveText(/^Run \d+\.2 - \d{2}:\d{2}$/)
  const repeatLabel = (await runOptions.first().innerText()).trim()

  await species.getByText('Feedstock', { exact: true }).click()
  await page.getByRole('tab', { name: 'Model', exact: true }).click()
  await model.getByRole('tab', { name: 'Scheduled feeds', exact: true }).click()
  const add = model.getByRole('button', { name: 'Add pulse' })
  await add.click()
  await add.click()
  const feeds = model.locator('[data-delete-kind="feed"]')
  await rename(feeds.first().locator('.row b'), 'Name feed 1', 'First dose')
  await rename(feeds.last().locator('.row b'), 'Name feed 2', 'Second dose')
  await feeds.first().getByRole('button', { name: 'Remove feed 1' }).click()
  await expect(feeds.locator('.row b')).toHaveText(['Second dose'])
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(feeds.locator('.row b')).toHaveText(['First dose', 'Second dose'])

  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.reload()
  await expect(species.getByText('Feedstock', { exact: true })).toBeVisible()
  await expect(species.getByText('Starting material')).toBeVisible()
  await expect(reaction).toBeVisible()
  await expect(runs.getByText('Baseline')).toBeVisible()
  await expect(recordedRun).toHaveText(baselineLabel)
  await expect(runOptions.first()).toHaveText(repeatLabel)
  await model.getByRole('tab', { name: 'Scheduled feeds', exact: true }).click()
  await expect(feeds.locator('.row b')).toHaveText(['First dose', 'Second dose'])

  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Archive', exact: true }).click()
  const archive = info.outputPath('named-items.emergens')
  await (await download).saveAs(archive)
  await species.getByRole('button', { name: 'Remove Feedstock', exact: true }).click()
  await expect(species.getByText('Feedstock', { exact: true })).toHaveCount(0)
  await page.locator('input[accept*="emergens"]').setInputFiles(archive)
  await expect(species.getByText('Feedstock', { exact: true })).toBeVisible()
  await expect(species.getByText('Starting material')).toBeVisible()
  await expect(reaction).toBeVisible()
  await expect(runs.getByText('Baseline')).toBeVisible()
  await expect(recordedRun).toHaveText(baselineLabel)
  await expect(runOptions.first()).toHaveText(repeatLabel)
  await expect(feeds.locator('.row b')).toHaveText(['First dose', 'Second dose'])
})
