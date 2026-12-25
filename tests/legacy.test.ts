import { expect, test } from 'vitest'
import { isLegacyProject, migrateLegacyProject } from '../packages/workbench/legacy'

const metaData = { version: '1.0.1' }
const parameter = (controlAddress: string, value: unknown) => ({ controlAddress, value })

test('migrates a saved Gillespie experiment with reversible rates and repeated species', () => {
  const legacy = {
    metaData,
    simulation: {
      parameters: [
        parameter('/gillespieMode', true),
        parameter('/totalTime', 1000),
        parameter('/dt', 0.05),
        parameter('/checkpoints', 300),
      ],
    },
    currentSimul: {
      entities: [
        {
          name: 'A',
          startConcent: [{ patch: 0, startConcent: 1.8 }],
          concent: [{ patch: 0, concent: 99 }],
          creationRate: 0.2,
          destructionRate: 0.3,
        },
        { name: '2', startConcent: [{ patch: 0, startConcent: 0 }] },
      ],
      reactions: [
        {
          name: 'A+A=2',
          reactants: [{ ent: 'A' }, { ent: 'A' }],
          products: [{ ent: '2' }],
          assocRate: 0.35,
          dissocRate: 0.04,
        },
      ],
    },
  }
  expect(isLegacyProject(legacy)).toBe(true)
  const project = migrateLegacyProject(legacy)
  const { spec } = project
  expect(isLegacyProject(project)).toBe(false)
  expect(spec).toMatchObject({ method: 'ssa', duration: 1000, step: 0.05, every: 66, seed: '42' })
  expect(spec.model.volume * 6.02214076e17).toBeCloseTo(1)
  expect(spec.model.species[0]).toMatchObject({ id: 'A', initial: 1, source: 0.2, sink: 0.3 })
  expect(spec.model.species[1]).toMatchObject({ id: 's1', name: '2', initial: 0, source: 0 })
  expect(spec.model.reactions).toEqual([
    { id: 'r1', left: ['A', 'A'], right: ['s1'], rate: 0.35, reverse: 0.04 },
  ])
  expect(project).not.toHaveProperty('ui.reactionNames')
})

test('reads older scalar concentrations and flat saved reaction fields', () => {
  const project = migrateLegacyProject({
    metaData: { version: '1.0.0' },
    simulation: { parameters: [parameter('/detectEquil', true), parameter('/eps', 0.0002)] },
    currentSimul: {
      entities: [
        { name: 'A', startConcent: 2, chemostat: true },
        { name: 'B', startConcent: 0.1 },
      ],
      reactions: [
        { name: 'A+A=B', reactant1: 'A', reactant2: 'A', product: 'B', assocRate: 1, dissocRate: 0 },
      ],
    },
  })
  expect(project.spec).toMatchObject({ method: 'euler', equilibrium: 0.0002 })
  expect(project.spec.model.species[0]).toMatchObject({ initial: 2, fixed: true })
  expect(project.spec.model.reactions[0]).toMatchObject({
    left: ['A', 'A'],
    right: ['B'],
    rate: 1,
    reverse: 0,
  })
})

test('reconstructs rates from the editor when saved entities have no names', () => {
  const project = migrateLegacyProject({
    metaData,
    currentSimul: { entities: [{ name: '', startConcent: 8 }], reactions: null },
    settings: {
      parameters: [
        parameter('/fixSeedOfRandomGenerator', true),
        parameter('/seedOfRandomGenerator', '000123'),
      ],
    },
    entities: {
      items: [
        { niceName: 'r1' },
        { niceName: 'B', parameters: [parameter('/freeEnergy', -2), parameter('/creationRate', 0.3)] },
      ],
    },
    reactions: {
      items: [
        {
          niceName: 'r1+r1=B',
          parameters: [parameter('/energyBarrier', 0), parameter('/reversible', true)],
          containers: {
            reactants: { parameters: [parameter('/reactant1', '/r1'), parameter('/reactant2', '/r1')] },
            products: { parameters: [parameter('/product1', '/b')] },
          },
        },
      ],
    },
  })
  expect(project.spec.seed).toBe('123')
  expect(project.spec.model.species[0]).toMatchObject({ initial: 0.5, source: 0 })
  expect(project.spec.model.species[1].source).toBe(0.3)
  expect(project.spec.model.reactions[0]).toEqual({
    id: 'r2',
    left: ['r1', 'r1'],
    right: ['B'],
    rate: 1,
    reverse: Math.exp(-2),
  })
})

test('rejects unknown entity references and spatial projects', () => {
  expect(() =>
    migrateLegacyProject({
      metaData,
      currentSimul: {
        entities: [{ name: 'A', startConcent: 2 }],
        reactions: [
          {
            name: 'A=B',
            reactants: [{ ent: 'A' }],
            products: [{ ent: 'B' }],
            assocRate: 1,
            dissocRate: 0,
          },
        ],
      },
    }),
  ).toThrow(/unknown or ambiguous legacy entity.*B/i)
  expect(() =>
    migrateLegacyProject({
      metaData,
      currentSimul: {
        entities: [
          {
            name: 'A',
            startConcent: [
              { patch: 0, startConcent: 1 },
              { patch: 1, startConcent: 2 },
            ],
          },
        ],
      },
    }),
  ).toThrow(/spatial patches/i)
})
