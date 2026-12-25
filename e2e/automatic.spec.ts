import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import type { RunSpec } from '../packages/contracts/types'

async function connectLab(page: Page) {
  await page.route('**/deployment.json', (route) => route.fulfill({ json: { apiBase: '/api/v1' } }))
  await page.route('**/api/v1/capabilities', (route) =>
    route.fulfill({
      json: {
        protocolMajor: 1,
        durable: true,
        methods: ['euler'],
        retentionHours: 24,
        studies: ['steady'],
        nativeSolvers: ['polynomial'],
      },
    }),
  )
}

test('one click runs a native search and still shows the numerical analysis', async ({ page }) => {
  await connectLab(page)
  let submissions = 0
  let bytes = ''
  await page.route('**/api/v1/jobs**', (route) => {
    const request = route.request()
    expect(request.headers().authorization).toBeUndefined()
    if (request.method() === 'POST') {
      submissions++
      const { solver } = request.postDataJSON()
      expect(Object.keys(solver).sort()).toEqual(['kind', 'spec'])
      expect(solver.kind).toBe('polynomial')
      bytes = JSON.stringify({
        solverRequest: solver,
        evidence: {
          status: 'witnessFound',
          variables: ['A', 'B'],
          roots: [
            { point: [0, 1], residual: 0 },
            { point: [0.25, 0.75], residual: 0 },
            { point: [0.75, 0.25], residual: 0 },
          ],
        },
      })
      return route.fulfill({ json: { id: 'native-search' } })
    }
    if (request.url().endsWith('/chunks/evidence')) return route.fulfill({ body: bytes })
    return route.fulfill({
      json: { state: 'completed', sha256: createHash('sha256').update(bytes).digest('hex') },
    })
  })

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
  await expect(result).toContainText('3 roots found')
  await expect(result.getByRole('img', { name: /^A · Root 1 · 0\.75 µM/ })).toBeVisible()
  await expect(result.getByRole('img', { name: /^A · Root 3 · 0\.25 µM/ })).toBeVisible()
  const unclassified = result.getByRole('button', { name: 'Root 3', exact: true })
  await expect(unclassified).toHaveAccessibleDescription('Stability unavailable')
  await expect(unclassified.locator('svg.lucide-circle-question-mark')).toBeVisible()
  await result.getByRole('button', { name: 'Root 1', exact: true }).click()
  await expect(result.getByText('Stable', { exact: true })).toBeVisible()
  await expect(result.getByText('Use as starting levels')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Lab research' })).toHaveCount(0)
  await expect(page.getByLabel('Research access token')).toHaveCount(0)
  await expect(page.getByText(/^Saved \d{2}:\d{2}$/)).toBeVisible()
  await page.reload()
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  await expect(result).toContainText('3 roots found')
  await expect(unclassified).toHaveAccessibleDescription('Stability unavailable')
  expect(submissions).toBe(1)
})

test('one click falls back through the lab study to the browser', async ({ page }) => {
  await connectLab(page)
  const methods: string[] = []
  await page.route('**/api/v1/jobs', (route) => {
    const input = route.request().postDataJSON()
    methods.push(input.solver?.kind ?? input.request.kind)
    return route.fulfill({ status: 503 })
  })

  await page.goto('./workbench/')
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  await page.getByRole('button', { name: 'Analyze', exact: true }).click()
  await expect(
    page.getByText('Completed on this device after the lab could not complete the analysis.'),
  ).toBeVisible()
  await expect(page.getByText('Use as starting levels')).toBeVisible()
  expect(methods).toEqual(['polynomial', 'steady'])
})

test('Run automatically uses the lab for routine simulations', async ({ page }) => {
  await connectLab(page)
  const completedAt = '2026-12-25T13:32:00Z'
  const submissions: RunSpec[] = []
  let rejectSubmission = false
  await page.route('**/api/v1/jobs**', (route) => {
    expect(route.request().headers().authorization).toBeUndefined()
    if (route.request().method() === 'POST') {
      if (rejectSubmission) return route.fulfill({ status: 503 })
      submissions.push(route.request().postDataJSON())
      return route.fulfill({ json: { id: `lab-run-${submissions.length}` } })
    }
    if (route.request().url().endsWith('/result')) {
      const spec = submissions[0]
      return route.fulfill({
        json: {
          spec,
          provider: 'lab',
          engine: 'test',
          digest: 'a'.repeat(64),
          termination: 'duration',
          t: [0, spec.duration],
          values: spec.model.species.map((species) => [species.initial, species.initial]),
        },
      })
    }
    return route.fulfill({ json: { state: 'completed', progress: 1, completedAt } })
  })

  await page.goto('./workbench/')
  const run = page.getByRole('button', { name: 'Run', exact: true })
  await expect(page.getByLabel('Run location')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Lab run', exact: true })).toHaveCount(0)
  const labOptions = page.getByRole('button', { name: 'Lab options', exact: true })
  await expect(labOptions).toHaveAttribute('aria-expanded', 'false')
  await run.click()
  await labOptions.click()
  await expect(page.getByText('Job lab-run-1')).toBeVisible()
  await page.getByRole('tab', { name: 'Runs', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Runs · 1', exact: true })).toBeVisible()
  const time = await page.evaluate((date) => {
    const time = new Date(date)
    return [time.getHours(), time.getMinutes()].map((part) => String(part).padStart(2, '0')).join(':')
  }, completedAt)
  const revision = submissions[0].model.revision
  const label = `Run ${revision} - ${time}`
  const options = page.getByLabel('Recorded run').locator('option')
  const runs = page.getByRole('tabpanel', { name: 'Runs', exact: true })
  await expect(options.first()).toHaveText(label)
  await expect(runs.getByRole('button', { name: label })).toBeVisible()
  await expect(page.getByLabel('Lab token')).toHaveCount(0)

  await run.click()
  const repeatedLabel = `Run ${revision}.2 - ${time}`
  await expect(options.first()).toHaveText(repeatedLabel)
  await expect(options.nth(1)).toHaveText(label)
  await page.getByRole('tab', { name: 'Simulation', exact: true }).click()
  if ((await labOptions.getAttribute('aria-expanded')) === 'false') await labOptions.click()
  const reconnect = page.getByRole('button', { name: 'Reconnect', exact: true })
  await reconnect.click()
  await expect(reconnect).toBeEnabled()
  await expect(options).toHaveCount(2)
  await expect(options.first()).toHaveText(repeatedLabel)
  expect(submissions).toHaveLength(2)

  rejectSubmission = true
  await run.click()
  await expect(
    page.getByText('Completed on this device after the lab could not complete the run.'),
  ).toBeVisible()
  await expect(options).toHaveCount(3)
})
