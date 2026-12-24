import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

const { LAB_TEST_URL, LAB_TEST_TOKEN } = process.env
assert(LAB_TEST_URL && LAB_TEST_TOKEN)
const base = LAB_TEST_URL + '/api/v1'
const fixture = (file) => JSON.parse(readFileSync('fixtures/' + file, 'utf8'))
const capabilities = await (await fetch(base + '/capabilities')).json()
assert.deepEqual(capabilities.nativeSolvers, ['discover', 'pac', 'multi-pac', 'cac', 'polynomial'])
async function job(request, expected) {
  const key = randomUUID()
  const call = (path, method = 'GET', body) =>
    fetch(base + '/jobs' + path, {
      method,
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
      redirect: 'error',
      headers: {
        Authorization: 'Bearer ' + LAB_TEST_TOKEN,
        'Content-Type': 'application/json',
        'Idempotency-Key': key,
      },
    })
  const invalid = await call('', 'POST', { solver: { ...request, command: '/bin/sh' } })
  assert.equal(invalid.status, 422)
  const submission = await call('', 'POST', { solver: request })
  assert.equal(submission.status, 202)
  const { id } = await submission.json()
  assert.equal((await (await call('', 'POST', { solver: request })).json()).id, id)
  const url = '/' + id
  try {
    let status
    for (let i = 0; i < 120; i++) {
      const current = await call(url)
      assert.equal(current.status, 200)
      status = await current.json()
      if (['completed', 'failed', 'cancelled'].includes(status.state)) break
      await delay(250)
    }
    assert.equal(status.state, 'completed', status.reason)
    assert.equal(status.chunk, 'evidence')
    assert.equal(status.method, request.kind)
    assert.equal((await call(url + '/chunks/samples')).status, 404)
    const evidence = await call(url + '/chunks/evidence')
    assert.equal(evidence.status, 200)
    const bytes = Buffer.from(await evidence.arrayBuffer())
    assert.equal(createHash('sha256').update(bytes).digest('hex'), status.sha256)
    const response = JSON.parse(bytes)
    assert.deepEqual(await (await call(url + '/result')).json(), response)
    assert.equal(response.solverRequest.kind, request.kind)
    assert.equal(response.provider, 'lab')
    assert(response.evidence.solverVersions.z3)
    assert(response.evidence.solverVersions.msolve)
    expected(response.evidence, response.solverRequest)
    console.log(request.kind, response.evidence.status, response.evidence.solverVersions)
  } finally {
    await call(url + '/cancel', 'POST')
    assert.equal((await call(url, 'DELETE')).status, 204)
  }
}

await job(fixture('discover-request.json'), (e) => {
  assert.equal(e.status, 'witnessFound')
  assert.equal(e.completeUnderBounds, true)
  assert.deepEqual(e.cores[0].witness, { r1: 3, r2: 2 })
})
const polynomial = fixture('polynomial-request.json')
const amount = '1.50000000000000000000000000000000000000001'
polynomial.spec.model.species[0].source = amount
await job(polynomial, (e, request) => {
  assert.equal(e.status, 'witnessFound')
  assert.equal(e.roots[0].point, 1.5)
  assert.equal(request.spec.model.species[0].source, amount)
  assert(e.roots[0].residual < 1e-9)
  assert(e.polynomial.includes(amount.replace('.', '')))
})
const grid = fixture('cac-grid-request.json')
await job(grid, (e) => {
  assert.equal(e.status, 'witnessFound')
  assert.deepEqual(e.exactWitness, { A: '1/2' })
  assert.deepEqual(e.netFluxes, { r1: '1/20' })
  assert.equal(e.minimumProduction, '1/20')
})
await job({ ...grid, gridDenominator: 1 }, (e) => {
  assert.equal(e.status, 'provenUnsatUnderBounds')
  assert.equal(e.gridDenominator, 1)
})
