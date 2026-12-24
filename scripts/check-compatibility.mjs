import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

// Conservative check for the specific JSON Schema subset generated here.
// Readers must accept the preview's existing inputs. Conditional constructs
// and reference targets require explicit review whenever their shape changes.
export function checkReader(previous, next, path = '$') {
  const annotations = ['title', 'description', 'examples', '$comment']
  const keys = new Set([...Object.keys(previous), ...Object.keys(next)])
  for (const key of keys) {
    if (annotations.includes(key)) continue
    const a = previous[key],
      b = next[key]
    const location = path + '.' + key
    if (key === 'properties' && previous.additionalProperties === false && a) {
      for (const [name, property] of Object.entries(a)) {
        assert(b && Object.hasOwn(b, name), 'Removed field ' + location + '.' + name)
        checkReader(property, b[name], location + '.' + name)
      }
    } else if (key === 'items' && a && b) {
      checkReader(a, b, location)
    } else if (key === 'required') {
      for (const field of b ?? []) assert(a?.includes(field), 'New required field ' + path + '.' + field)
    } else if (key === 'enum' && a && b) {
      for (const member of a) assert(b.includes(member), 'Removed value ' + member + ' at ' + path)
    } else {
      assert.deepEqual(b, a, 'Review changed constraint ' + location)
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const baseline = 'v0.5.0-preview'
  for (const name of ['model', 'run', 'result', 'manifest']) {
    const file = 'packages/contracts/' + name + '.schema.json'
    const previous = JSON.parse(
      execFileSync('git', ['show', baseline + ':' + file], { encoding: 'utf8' }),
    )
    checkReader(previous, JSON.parse(readFileSync(file, 'utf8')), name)
    console.log(name, 'reader accepts the schema from', baseline)
  }
}
