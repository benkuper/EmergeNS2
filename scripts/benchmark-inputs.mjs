import { readFileSync } from 'node:fs'
const base = JSON.parse(readFileSync('fixtures/decay.json'))
const chain = (n, hub = false) => {
  const s = structuredClone(base)
  s.model.species = Array.from({ length: n }, (_, i) => ({
    ...base.model.species[0],
    id: 'S' + i,
    initial: i ? 0 : 10,
  }))
  s.model.reactions = s.model.species.slice(1).map((a, i) => ({
    id: 'r' + i,
    left: ['S' + (hub ? 0 : i)],
    right: [a.id],
    rate: hub ? 0.01 : 1,
    reverse: 0.1,
  }))
  s.duration = n === 1000 ? 1 : 10
  s.every = 100
  return s
}
const ssa = chain(10)
ssa.method = 'ssa'
ssa.model.volume = 200 / 6.02214076e17
const grid = chain(100)
grid.model.exchanges = []
for (let i = 0; i < 100; i++)
  for (const d of [1, 10])
    if (i >= d && (d === 10 || i % 10))
      grid.model.exchanges.push({ a: i, b: i - d, va: 1, vb: 1, k: 0.1 })
const specs = [chain(10), chain(100), chain(1000), chain(100, true), ssa, grid]
const names = ['Chain 10', 'Chain 100', 'Chain 1000', 'Hub 100', 'Events 10', 'Grid 10×10']
export { names, specs }
