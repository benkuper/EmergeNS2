import { test, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { initSync, analyze } from '../apps/web/src/lib/wasm/web_bindings'
initSync({ module: readFileSync('apps/web/src/lib/wasm/web_bindings_bg.wasm') })
test.each([
  ['decay', { kind: 'steady' }],
  ['conserved-ring', { kind: 'steady' }],
  ['autocatalysis', { kind: 'cores' }],
  ['path', { kind: 'path', endpoint: 1 }],
  ['path', { kind: 'path', endpoint: 1, intervals: 128, bend: -0.2 }],
  ['conserved-path', { kind: 'path', endpoint: [0.25, 0.75], intervals: 64, bend: 0.2 }],
  ['decay', { kind: 'escape', level: 1, bins: 4, trials: 3, startIndex: 2, direction: 'atLeast' }],
  ['decay', { kind: 'escape', level: 1 }],
] as const)(
  'native and Wasm evidence %s %o',
  (file, p) => {
    const s = readFileSync('fixtures/' + file + '.json', 'utf8'),
      q = JSON.stringify(p)
    const native = JSON.parse(
      execFileSync('cargo', ['run', '--quiet', '-p', 'cli', '--', q], { input: s }).toString(),
    ).evidence
    const web = JSON.parse(analyze(s, q)).evidence
    if (p.kind === 'path') {
      expect(web.converged).toBe(true)
      expect(web.intervals).toEqual(native.intervals)
      expect(web.residual).toBeLessThan(1e-6)
      expect(web.path).toHaveLength(native.path.length)
      for (const [index, point] of web.path.entries()) {
        if (Array.isArray(point)) {
          expect(point).toHaveLength(native.path[index].length)
          for (const [column, value] of point.entries()) {
            expect(value).toBeCloseTo(native.path[index][column], 5)
          }
        } else expect(point).toBeCloseTo(native.path[index], 5)
      }
      expect(web.history.at(-1)).toBeCloseTo(native.history.at(-1), 8)
    } else if (p.kind === 'steady') {
      expect(web.roots[0].point[0]).toBeCloseTo(native.roots[0].point[0], 8)
      expect(web.roots[0].stability).toEqual(native.roots[0].stability)
      for (const result of [web, native]) {
        expect(result.roots[0].eigenmodes).toHaveLength(result.rank)
        for (const mode of result.roots[0].eigenmodes) {
          expect(mode.residual).toBeLessThan(1e-8)
          const norm = Math.hypot(...mode.real, ...mode.imaginary)
          expect(norm).toBeCloseTo(1, 8)
          if (file === 'conserved-ring') {
            expect(mode.eigenvalue[0]).toBeCloseTo(-1.5, 8)
            expect(Math.abs(mode.eigenvalue[1])).toBeCloseTo(Math.sqrt(3) / 2, 8)
            expect(mode.real.at(-1)).toBeCloseTo(0, 8)
            expect(mode.imaginary.at(-1)).toBeCloseTo(0, 8)
          }
        }
      }
    } else expect(web).toEqual(native)
  },
  60000,
)
