import { test, expect } from 'vitest'
import { validRun, validResult } from '../packages/contracts/validate.js'
import { checkReader } from '../scripts/check-compatibility.mjs'
import decay from '../fixtures/decay.json'
import run from '../packages/contracts/run.schema.json'

test('reject non-finite scientific values before serialization', () => {
  for (const value of [Infinity, -Infinity, NaN]) {
    expect(validRun({ ...decay, step: value })).toBe(false)
    expect(validRun({ ...decay, model: { ...decay.model, volume: value } })).toBe(false)
    expect(
      validResult({
        spec: decay,
        provider: 'browser',
        engine: '1',
        termination: 'horizon',
        t: [0],
        values: [[value]],
      }),
    ).toBe(false)
  }
})

test('old inputs remain readable when the wire format evolves', () => {
  const edited = structuredClone(run)
  Object.assign(edited.properties, { optional: { type: 'string' } })
  expect(() => checkReader(run, edited)).not.toThrow()
  edited.required.push('optional')
  expect(() => checkReader(run, edited)).toThrow(/required/)
  edited.required.pop()
  edited.properties.method.enum.pop()
  expect(() => checkReader(run, edited)).toThrow(/Removed value/)
  const nested = structuredClone(run)
  nested.properties.model.properties.species.items.properties.initial.minimum = 1
  expect(() => checkReader(run, nested)).toThrow(/initial.minimum/)
  expect(() => checkReader(run, { ...run, properties: {} })).toThrow(/Removed field/)
})
