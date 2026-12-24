#!/usr/bin/env node
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { inspect } from './loader.js'
const [cmd, dir = 'extension', out = 'extension.zip'] = process.argv.slice(2)
if (cmd === 'init') {
  mkdirSync(dir)
  for (const name of ['manifest.json', 'handlers.mjs', 'threshold.schema.json'])
    copyFileSync(new URL('../../design-kit/examples/' + name, import.meta.url), join(dir, name))
} else if (['inspect', 'test', 'pack'].includes(cmd)) {
  const bytes =
    cmd === 'inspect'
      ? readFileSync(dir)
      : zipSync(
          Object.fromEntries(
            ['manifest.json', 'handlers.mjs', 'threshold.schema.json']
              .filter((n) => existsSync(join(dir, n)))
              .map((n) => [n, readFileSync(join(dir, n))]),
          ),
          { mtime: new Date(2020, 0, 1) },
        )
  const p = await inspect(bytes)
  if (cmd === 'pack') writeFileSync(out, bytes)
  console.log(
    p.manifest.id,
    p.manifest.version,
    p.digest,
    p.manifest.contributions.map((c) => c.id),
  )
} else throw Error('Use init DIR, test DIR, pack DIR OUTPUT.zip or inspect FILE.zip')
