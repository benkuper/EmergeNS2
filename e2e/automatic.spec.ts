import { createHash } from 'node:crypto'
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
        evidence: { status: 'witnessFound', variables: ['A'], roots: [{ point: 1.25, residual: 0 }] },
      })
      return route.fulfill({ json: { id: 'native-search' } })
    }
    if (request.url().endsWith('/chunks/evidence')) return route.fulfill({ body: bytes })
    return route.fulfill({
      json: { state: 'completed', sha256: createHash('sha256').update(bytes).digest('hex') },
    })
  })

  await page.goto('./workbench/')
  await page.getByRole('tab', { name: 'Studies', exact: true }).click()
  await page.getByRole('button', { name: 'Analyze', exact: true }).click()
  const evidence = page.getByRole('region', { name: 'Lab research' })
  await expect(evidence.getByRole('heading', { name: 'Verified research evidence' })).toBeVisible()
  await evidence.getByText('Polynomial roots').click()
  await expect(evidence.getByRole('table', { name: 'Verified polynomial roots' })).toContainText('1.25')
  await expect(page.getByText('Use as starting levels')).toBeVisible()
  await expect(page.getByLabel('Research access token')).toHaveCount(0)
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

test('Run uses the browser for routine work and the lab for longer simulations', async ({ page }) => {
  await connectLab(page)
  const submissions: RunSpec[] = []
  await page.route('**/api/v1/jobs**', (route) => {
    expect(route.request().headers().authorization).toBeUndefined()
    if (route.request().method() === 'POST') {
      submissions.push(route.request().postDataJSON())
      return route.fulfill({ json: { id: 'long-run' } })
    }
    if (route.request().url().endsWith('/result')) {
      const spec = submissions[0]
      return route.fulfill({
        json: {
          spec,
          provider: 'lab',
          engine: 'test',
          termination: 'duration',
          t: [0, spec.duration],
          values: spec.model.species.map((species) => [species.initial, species.initial]),
        },
      })
    }
    return route.fulfill({ json: { state: 'completed', progress: 1 } })
  })

  await page.goto('./workbench/')
  const run = page.getByRole('button', { name: 'Run', exact: true })
  await run.click()
  await expect(page.locator('.uplot')).toBeVisible()
  expect(submissions).toHaveLength(0)

  await page.getByLabel('Duration · s').fill('1200')
  await page.getByLabel('Step · s', { exact: true }).fill('0.001')
  await page.getByLabel('Steps per sample').fill('1000')
  await run.click()
  await expect(page.getByText('Job long-run')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Runs · 2', exact: true })).toBeVisible()
  await expect(page.getByLabel('Lab token')).toHaveCount(0)
  expect(submissions.map((spec) => spec.duration)).toEqual([1200])
})
