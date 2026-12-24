import assert from 'node:assert/strict'
import { Worker } from 'node:worker_threads'

function invoke(code, input, handler) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./case.worker.mjs', import.meta.url), {
      workerData: { code, input, handler },
      resourceLimits: { maxOldGenerationSizeMb: 96 },
    })
    const timer = setTimeout(() => {
      reject(Error('Interpreter timed out'))
      void worker.terminate()
    }, 3000)
    worker.once('message', (result) => {
      resolve(result)
      void worker.terminate()
    })
    worker.once('error', reject)
    worker.once('exit', () => {
      clearTimeout(timer)
      reject(Error('Interpreter exited without a result'))
    })
  })
}

function project(c, fixture) {
  const input = {}
  if (c.permissions.includes('model.read')) {
    const { revision, species } = fixture.model
    input.model = { revision, species: species.map(({ id, initial }) => ({ id, initial })) }
    input.selectedIds = fixture.selectedIds ?? []
  }
  if (c.permissions.includes('file.selected.read')) input.text = fixture.text
  if (c.permissions.includes('results.selection.read')) {
    const { item, series } = fixture
    assert(
      item.speciesId === series.speciesId && item.level >= 0 && series.t.length === series.y.length,
      'Choose matching series and threshold',
    )
    Object.assign(input, { item, series })
  }
  return input
}

function checkOutput(c, fixture, value) {
  if (value?.kind === 'changes' && c.permissions.includes('changes.propose')) {
    assert(value.baseRevision === fixture.model.revision, 'Stale proposal')
    assert(Array.isArray(value.ops) && value.ops.length, 'Empty proposal')
    const ids = new Set(fixture.model.species.map((s) => s.id))
    for (const op of value.ops)
      assert(
        op.op === 'setInitial' && ids.delete(op.speciesId) && Number.isFinite(op.value) && op.value >= 0,
        'Invalid or duplicate starting value',
      )
    return
  }
  if (
    value?.kind === 'download' &&
    c.permissions.includes('download.propose') &&
    typeof value.text === 'string'
  )
    return
  if (
    c.kind === 'analysis' &&
    value?.kind === 'metric' &&
    typeof value.label === 'string' &&
    (value.value === null || Number.isFinite(value.value))
  )
    return
  throw Error('Unsupported or unauthorized output')
}

export async function testCases(pack, cases) {
  const handlers = new Map(
    pack.manifest.contributions.filter((c) => c.kind !== 'item').map((c) => [c.id, c]),
  )
  const missing = new Set(handlers.keys())
  assert(Array.isArray(cases) && cases.length <= 64, 'Expected up to 64 fixtures')
  for (const [index, fixture] of cases.entries()) {
    const c = handlers.get(fixture.handler)
    assert(c, 'Unknown handler in case ' + (index + 1))
    try {
      const result = await invoke(pack.code, project(c, fixture.input), c.id)
      checkOutput(c, fixture.input, result)
      assert.deepStrictEqual(result, fixture.expected)
      missing.delete(c.id)
    } catch (error) {
      throw Error('Case ' + (index + 1) + ' (' + c.id + ') failed. ' + error.message.slice(0, 1000))
    }
  }
  assert(!missing.size, 'Missing fixtures for ' + [...missing].join(', '))
  return cases.length
}
