import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID, createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { initSync, Simulation, analyze } from '../apps/web/src/lib/wasm/web_bindings.js'

const { LAB_TEST_URL, LAB_TEST_TOKEN } = process.env
assert(LAB_TEST_TOKEN && LAB_TEST_URL, 'Set LAB_TEST_TOKEN and LAB_TEST_URL for a disposable lab')
initSync({ module: readFileSync('apps/web/src/lib/wasm/web_bindings_bg.wasm') })
const decay = JSON.parse(readFileSync('fixtures/decay.json', 'utf8'))
const specs = [
  decay,
  { ...decay, method: 'noise' },
  JSON.parse(readFileSync('fixtures/ssa-dependencies.json', 'utf8')),
  {
    ...decay,
    model: {
      ...decay.model,
      reactions: [],
      species: [...decay.model.species, { ...decay.model.species[0], id: 'B', initial: 0 }],
      exchanges: [{ a: 0, b: 1, va: 1, vb: 2, k: 0.5 }],
    },
  },
]
let key = randomUUID()
const call = async (path = '', method = 'GET', body) =>
  fetch(LAB_TEST_URL + '/api/v1/jobs' + path, {
    method,
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: 'Bearer ' + LAB_TEST_TOKEN,
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
    },
  })
async function read(path = '', method = 'GET', body, code = 200) {
  const res = await call(path, method, body)
  assert.equal(res.status, code, path + ' returned ' + res.status)
  return res.json()
}
const input = JSON.stringify(specs)
// A partial document must never reserve the idempotency key.
assert([400, 422].includes((await call('', 'POST', input.slice(0, -2))).status))
const { id } = await read('', 'POST', input, 202)
const url = '/' + id
try {
  assert.equal((await read('', 'POST', input, 202)).id, id)
  let info = await read(url)
  for (let i = 0; i < 120 && ['queued', 'running'].includes(info.state); i++) {
    await delay(250)
    info = await read(url)
  }
  assert.equal(info.state, 'completed', info.reason)
  const lab = await read(url + '/result')
  assert.equal(lab.length, specs.length)
  const response = await call(url + '/chunks/samples')
  assert.equal(response.status, 200)
  const samples = Buffer.from(await response.arrayBuffer())
  assert.equal(createHash('sha256').update(samples).digest('hex'), info.sha256)
  let offset = 0
  for (const [index, spec] of specs.entries()) {
    const json = JSON.stringify(spec)
    const native = JSON.parse(
      execFileSync('cargo', ['run', '--quiet', '--locked', '-p', 'cli'], { input: json }),
    )
    const sim = new Simulation(json)
    let wasm
    try {
      while (sim.advance(256) < 1) {}
      wasm = JSON.parse(sim.result())
    } finally {
      sim.free()
    }
    const remote = lab[index]
    assert.equal(remote.provider, 'lab')
    for (const result of [native, wasm]) {
      for (const key of ['digest', 'engine', 'precision', 'rng', 'termination', 't'])
        assert.deepEqual(result[key], remote[key], key + ' for ' + spec.method)
      assert.equal(result.values.length, remote.values.length)
      for (const [i, col] of remote.values.entries()) {
        assert.equal(result.values[i].length, col.length)
        for (const [j, value] of col.entries())
          assert(
            Math.abs(result.values[i][j] - value) <= 1e-10 * (1 + Math.abs(value)),
            spec.method + ' sample ' + j,
          )
      }
      const events = result.events ?? [],
        expected = remote.events ?? []
      assert.equal(events.length, expected.length)
      for (const [j, event] of events.entries()) {
        assert.equal(event.channel, expected[j].channel)
        assert(Math.abs(event.time - expected[j].time) < 1e-10)
      }
    }
    for (const column of [remote.t, ...remote.values])
      for (const value of column) {
        assert.equal(samples.readDoubleLE(offset), value)
        offset += 8
      }
    console.log(
      spec.model.exchanges ? 'diffusion' : spec.method,
      remote.digest,
      remote.t.length,
      'samples',
      remote.events?.length ?? 0,
      'events',
    )
  }
  assert.equal(offset, samples.length)
} finally {
  await call(url + '/cancel', 'POST')
  const deleted = await call(url, 'DELETE')
  assert.equal(deleted.status, 204)
  assert.equal((await call(url)).status, 404)
}

key = randomUUID()
const modelText = readFileSync('fixtures/conserved-ring.json', 'utf8')
const request = { kind: 'steady' }
const named = JSON.stringify({ spec: JSON.parse(modelText), request })
const { id: studyId } = await read('', 'POST', named, 202)
const studyUrl = '/' + studyId
try {
  let info = await read(studyUrl)
  for (let i = 0; i < 120 && ['queued', 'running'].includes(info.state); i++) {
    await delay(250)
    info = await read(studyUrl)
  }
  assert.equal(info.state, 'completed', info.reason)
  const lab = await read(studyUrl + '/result')
  const cli = JSON.parse(
    execFileSync('cargo', ['run', '--quiet', '--locked', '-p', 'cli', '--', JSON.stringify(request)], {
      input: modelText,
    }),
  )
  const wasm = JSON.parse(analyze(modelText, JSON.stringify(request)))
  for (const result of [lab, cli, wasm]) {
    const { rank, roots } = result.evidence
    assert.equal(rank, 2)
    assert.equal(roots[0].stability, 'stable')
    assert.equal(roots[0].eigenmodes.length, 2)
    for (const mode of roots[0].eigenmodes) {
      assert(Math.abs(mode.eigenvalue[0] + 1.5) < 1e-8)
      assert(Math.abs(Math.abs(mode.eigenvalue[1]) - Math.sqrt(3) / 2) < 1e-8)
      assert(mode.residual < 1e-8)
      assert(Math.abs(mode.real[3]) < 1e-8 && Math.abs(mode.imaginary[3]) < 1e-8)
    }
  }
  console.log('CLI, Wasm and lab report both verified modes for the conserved ring')
} finally {
  await call(studyUrl + '/cancel', 'POST')
  assert.equal((await call(studyUrl, 'DELETE')).status, 204)
}
