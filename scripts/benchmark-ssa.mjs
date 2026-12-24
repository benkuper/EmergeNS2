import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { arch, cpus, platform } from 'node:os'

const baseline = process.argv[2]
assert(baseline, 'Pass a baseline checkout that has crates/engine/examples/measure.rs')
const spec = JSON.parse(readFileSync('fixtures/ssa-dependencies.json', 'utf8'))
spec.model.volume = 4 / 6.02214076e17
spec.model.species = Array.from({ length: 400 }, (_, i) => ({
  id: 'S' + i,
  name: 'S' + i,
  initial: i % 2 ? 0 : 4,
  fixed: false,
  source: 0,
  sink: 0,
}))
spec.model.reactions = Array.from({ length: 200 }, (_, i) => ({
  id: 'r' + i,
  left: ['S' + 2 * i],
  right: ['S' + (2 * i + 1)],
  rate: 1,
  reverse: 1,
}))
const input = JSON.stringify([spec])
function test(cwd) {
  const [report] = JSON.parse(
    execFileSync(
      'cargo',
      ['run', '--locked', '-q', '--release', '-p', 'engine', '--example', 'measure'],
      { cwd, input },
    ),
  )
  const warm = report.timings.slice(1).sort((a, b) => a - b)
  return {
    median: (warm[9] + warm[10]) / 2,
    p95: warm[18],
    evidence: report.evidence,
  }
}
const before = test(baseline)
const after = test('.')
assert.deepEqual(before.evidence, after.evidence)
console.log(
  JSON.stringify(
    {
      system: [platform(), arch(), cpus()[0].model],
      units: 'ms',
      profile: 'release',
      repetitions: 20,
      species: 400,
      channels: 400,
      digest: after.evidence.digest,
      events: after.evidence.events,
      before: { median: before.median, p95: before.p95 },
      after: { median: after.median, p95: after.p95 },
    },
    null,
    2,
  ),
)
