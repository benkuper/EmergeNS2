import { test, expect } from '@playwright/test'
test('multiplicity and graph survive keyboard edits and undo', async ({ page }) => {
  await page.goto('./workbench/')
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.getByRole('tab', { name: 'Model', exact: true }).click()
  await page.getByRole('tab', { name: 'Scheduled feeds', exact: true }).click()
  await page.getByRole('button', { name: 'Add pulse' }).click()
  const feed = page.locator('[data-delete-kind="feed"] .row b')
  const reaction = page
    .getByRole('tabpanel', { name: 'Reactions', exact: true })
    .locator('.reaction-row')
  await expect(feed).toContainText('A +')
  await reaction.click()
  const reactants = page.getByRole('group', { name: 'Reactants', exact: true })
  await reactants.getByRole('combobox').selectOption('A')
  await expect(reaction).toHaveText('A + A ⇌ B')
  await page.getByRole('tab', { name: 'Graph', exact: true }).click()
  await expect(page.locator('canvas').first()).toBeVisible()
  await page.getByRole('tab', { name: 'Scheduled feeds', exact: true }).click()
  await page.getByRole('button', { name: 'A Substrate' }).click()
  await page.getByRole('heading', { name: 'A', exact: true }).getByRole('button').dblclick()
  const name = page.getByLabel('Entity ID A', { exact: true })
  await expect(name).toHaveValue('A')
  await name.fill('R')
  await name.pressSequentially('eagent')
  await name.press('Enter')
  await expect(page.getByRole('heading', { name: 'Reagent', exact: true })).toBeVisible()
  await expect(reaction).toHaveText('Reagent + Reagent ⇌ B')
  await expect(feed).toContainText('Reagent +')
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('button', { name: 'A Substrate' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'A', exact: true })).toBeVisible()
  await expect(feed).toContainText('A +')
  await page.getByRole('button', { name: 'Redo' }).click()
  await expect(page.getByRole('heading', { name: 'Reagent', exact: true })).toBeVisible()
  await expect(feed).toContainText('Reagent +')
  await page.getByRole('button', { name: 'Undo' }).click()
  await reaction.click()
  const substrate = reactants.getByRole('button', { name: 'Remove Substrate (A)' })
  await expect(substrate).toHaveCount(2)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(substrate).toHaveCount(1)
})

test('wheel zoom animates around the pointer and combines rapid input', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('./workbench/')
  const graph = page.getByLabel('Interactive reaction network graph')
  const pointer = { x: 100, y: 120 }
  await graph.hover({ position: pointer })
  await expect(graph.locator('canvas').first()).toBeVisible()
  const camera = (scroll = false) =>
    graph.evaluate(
      (element, { scroll, pointer }) => {
        type Camera = {
          zoom(value?: number): number
          pan(): { x: number; y: number }
        }
        const instance = (element as HTMLElement & { _cyreg: { cy: Camera } })._cyreg.cy
        if (scroll) {
          instance.zoom(1)
          const bounds = element.getBoundingClientRect()
          for (let i = 0; i < 2; i++) {
            element.dispatchEvent(
              new WheelEvent('wheel', {
                deltaY: 100,
                clientX: bounds.left + pointer.x,
                clientY: bounds.top + pointer.y,
                bubbles: true,
                cancelable: true,
              }),
            )
          }
        }
        const zoom = instance.zoom()
        const pan = instance.pan()
        return { zoom, pan }
      },
      { scroll, pointer },
    )

  const start = await camera(true)
  expect(start.zoom).toBe(1)
  await expect.poll(async () => (await camera()).zoom).toBeLessThan(0.75)
  const end = await camera()
  expect((pointer.x - start.pan.x) * end.zoom + end.pan.x).toBeCloseTo(pointer.x, 0)
  expect((pointer.y - start.pan.y) * end.zoom + end.pan.y).toBeCloseTo(pointer.y, 0)

  await page.mouse.wheel(0, -100)
  await expect.poll(async () => (await camera()).zoom).toBeGreaterThan(end.zoom)
})

test('F frames the reaction graph after zooming in', async ({ page }) => {
  await page.goto('./workbench/')
  const graph = page.getByLabel('Interactive reaction network graph')
  await expect(graph.locator('canvas').first()).toBeVisible()
  const camera = (disturb = false) =>
    graph.evaluate((element, disturb) => {
      type Camera = {
        zoom(value?: number): number
        pan(value?: { x: number; y: number }): { x: number; y: number }
        elements(): object
        getFitViewport(
          elements: object,
          padding: number,
        ): { zoom: number; pan: { x: number; y: number } }
      }
      const instance = (element as HTMLElement & { _cyreg: { cy: Camera } })._cyreg.cy
      if (disturb) {
        instance.zoom(1.8)
        instance.pan({ x: -140, y: 17 })
      }
      const bounds = instance.getFitViewport(instance.elements(), 48)
      const pan = instance.pan()
      return {
        zoomError: Math.abs(instance.zoom() - bounds.zoom),
        panError: Math.hypot(pan.x - bounds.pan.x, pan.y - bounds.pan.y),
      }
    }, disturb)
  await graph.focus()
  expect((await camera(true)).panError).toBeGreaterThan(20)
  await page.keyboard.press('f')
  await expect.poll(async () => (await camera()).zoomError).toBeLessThan(0.001)
  await expect.poll(async () => (await camera()).panError).toBeLessThan(4)
})
