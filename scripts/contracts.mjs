import { compile } from 'json-schema-to-typescript'
import { writeFileSync } from 'node:fs'
import Ajv from 'ajv/dist/2020.js'
import standaloneCode from 'ajv/dist/standalone/index.js'
import manifest from '../design-kit/contracts/manifest.schema.json' with { type: 'json' }
const str = { type: 'string' },
  id = { ...str, pattern: '^[a-zA-Z][a-zA-Z0-9_-]{0,63}$' },
  num = { type: 'number' },
  positive = { ...num, exclusiveMinimum: 0 },
  amount = { ...num, minimum: 0 },
  integer = { type: 'integer', minimum: 0, maximum: 2147483647 }
const obj = (properties, title) => ({
  type: 'object',
  title,
  properties,
  additionalProperties: false,
  required: Object.keys(properties),
})
const array = (items, minItems = 0, maxItems = 10000) => ({ type: 'array', items, minItems, maxItems })
const species = obj(
  {
    id,
    name: { ...str, minLength: 1, maxLength: 80 },
    initial: amount,
    fixed: { type: 'boolean' },
    source: amount,
    sink: amount,
  },
  'Species',
)
const reaction = obj(
  { id, left: array(id, 0, 16), right: array(id, 0, 16), rate: amount, reverse: amount },
  'Reaction',
)
const model = obj(
  {
    revision: integer,
    unit: { const: 'µM' },
    volume: positive,
    species: array(species, 1, 1000),
    reactions: array(reaction),
    pulses: array(obj({ speciesId: id, step: { ...integer, minimum: 1 }, amount }, 'Pulse'), 0, 1024),
  },
  'Model',
)
model.properties.exchanges = array(
  obj({ a: integer, b: integer, va: positive, vb: positive, k: amount }, 'Exchange'),
  0,
  5000,
)
const run = obj(
  {
    version: { const: 1 },
    model,
    method: { enum: ['euler', 'noise', 'ssa'] },
    seed: { ...str, pattern: '^(0|[1-9][0-9]{0,18})$' },
    duration: positive,
    step: positive,
    every: { ...integer, minimum: 1 },
  },
  'RunSpec',
)
run.properties.equilibrium = positive
const result = obj(
  {
    spec: run,
    provider: str,
    engine: str,
    termination: str,
    t: array(amount),
    values: array(array(amount)),
  },
  'ResultManifest',
)
result.properties.digest = { type: 'string', pattern: '^[a-f0-9]{64}$' }
result.properties.precision = { const: 'f64' }
result.properties.rng = str
result.properties.events = array(obj({ time: amount, channel: integer }, 'Jump'), 0, 100000)
const ajv = new Ajv({ code: { source: true, esm: true }, strict: false, strictNumbers: true })
for (const [key, data] of Object.entries({ run, result, model, manifest })) {
  const schema = { $schema: 'https://json-schema.org/draft/2020-12/schema', ...data }
  writeFileSync('packages/contracts/' + key + '.schema.json', JSON.stringify(schema, null, 2) + '\n')
  ajv.addSchema(schema, key)
}
writeFileSync(
  'packages/contracts/types.ts',
  (await compile(result, 'ResultManifest', { maxItems: 0, ignoreMinAndMaxItems: true })) +
    (await compile({ ...manifest, title: 'Manifest' }, 'Manifest', {
      bannerComment: '',
      ignoreMinAndMaxItems: true,
    })),
)
writeFileSync(
  'packages/contracts/validate.js',
  'import ucs2 from "ajv/dist/runtime/ucs2length.js";import equal from "ajv/dist/runtime/equal.js";\n' +
    standaloneCode(ajv, {
      validRun: 'run',
      validResult: 'result',
      validModel: 'model',
      validManifest: 'manifest',
    })
      .replaceAll('require("ajv/dist/runtime/ucs2length").default', 'ucs2.default ?? ucs2')
      .replaceAll('require("ajv/dist/runtime/equal").default', 'equal.default ?? equal'),
)
