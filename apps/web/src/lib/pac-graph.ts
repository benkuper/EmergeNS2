import type { ElementDefinition, Position } from 'cytoscape'
import { pacTopology, type PacCore, type PacNetwork } from './pac-data'
import { reactionEquation } from './reaction-equation'

export const pacColors = { core: '#3f9486', food: '#78cb9d', waste: '#c7a8e8' } as const

function curveControls(source: Position, junction: Position, target: Position) {
  const dx = target.x - source.x
  const dy = target.y - source.y
  const length = Math.hypot(dx, dy)
  if (length === 0) {
    const x = junction.x - source.x
    const y = junction.y - source.y
    const sweep = (105 * Math.PI) / 180
    // Cytoscape places self-loop controls at 1.4 times the configured distance.
    return {
      bend: Math.hypot(x, y) / (1.4 * Math.cos(sweep / 2)),
      weight: 0.5,
      direction: `${Math.atan2(y, x) + Math.PI / 2}rad`,
      sweep: `${sweep}rad`,
    }
  }
  // Place the quadratic control point so the curve passes through the junction halfway along.
  const x = 2 * (junction.x - source.x) - dx / 2
  const y = 2 * (junction.y - source.y) - dy / 2
  return {
    bend: (dx * y - dy * x) / length,
    weight: (dx * x + dy * y) / (length * length),
  }
}

export function pacGraph(core: PacCore, network: PacNetwork, colors: Record<string, string>) {
  const { internal, names, order } = pacTopology(core, network)
  const terms = (side: ReadonlyMap<string, number>) =>
    [...side].map(([id, count]) => (count > 1 ? count + ' ' : '') + (names.get(id) ?? id))
  const speciesKey = (id: string) => JSON.stringify(['species', id])
  const radius = Math.max(100, 19 * order.length)
  const ring = order.map((entry, i) => {
    const angle = -Math.PI + (2 * Math.PI * i) / order.length
    const outward = { x: Math.cos(angle), y: Math.sin(angle) }
    return { entry, outward, position: { x: radius * outward.x, y: radius * outward.y } }
  })
  const positions = new Map(
    ring.flatMap(({ entry, position }) =>
      'species' in entry ? [[entry.species, position] as const] : [],
    ),
  )
  let hasFood = false
  let hasWaste = false
  const edges: ElementDefinition[] = []
  const nodes: ElementDefinition[] = []
  for (const [i, { entry, outward, position }] of ring.entries()) {
    if ('species' in entry) {
      const id = entry.species
      const label = names.get(id) ?? id
      nodes.push({
        data: {
          id: speciesKey(id),
          label,
          color: colors[id] ?? pacColors.core,
          help: label + ' (' + id + '). Core species.',
        },
        classes:
          internal.size === 1
            ? 'pac-node pac-core-species pac-single-species'
            : 'pac-node pac-core-species',
        position,
      })
      continue
    }
    const { id, flux, inputs, outputs } = entry.reaction
    const signedFlux = flux > 0 ? '+' + flux : '−' + -flux
    const equation = reactionEquation(terms(inputs), terms(outputs))
    const nodeId = JSON.stringify(['reaction', id])
    const prev = ring.at(i - 1)!.entry
    const next = ring[(i + 1) % ring.length].entry
    // Keep the main curve along the ring when its neighbors participate in the reaction.
    const from =
      'species' in prev && inputs.has(prev.species)
        ? prev.species
        : [...inputs.keys()].find((species) => internal.has(species))
    const to =
      'species' in next && outputs.has(next.species)
        ? next.species
        : [...outputs.keys()].find((species) => internal.has(species))
    const hasCurve = from !== undefined && to !== undefined
    const width = 2 + Math.min(2, Math.sqrt(Math.abs(flux)) - 1)
    const fluxHelp = '. Reaction flux ' + signedFlux + '.'
    if (hasCurve) {
      const inputCount = inputs.get(from)!
      const outputCount = outputs.get(to)!
      edges.push({
        data: {
          id: JSON.stringify(['curve', id]),
          source: speciesKey(from),
          target: speciesKey(to),
          junction: nodeId,
          label: '',
          inputCount: inputCount > 1 ? String(inputCount) : '',
          outputCount: outputCount > 1 ? String(outputCount) : '',
          color: '#a5b8ce',
          width,
          help: equation + fluxHelp,
          ...curveControls(positions.get(from)!, position, positions.get(to)!),
        },
        classes: from === to ? 'pac-flow pac-reaction-curve pac-loop' : 'pac-flow pac-reaction-curve',
      })
    }
    // The hidden junction anchors the food, waste, and any extra internal branches.
    nodes.push({ data: { id: nodeId, label: '' }, classes: 'pac-junction', grabbable: false, position })
    const boundary: ElementDefinition[] = []
    for (const [side, species] of [inputs, outputs].entries()) {
      const input = side === 0
      const role = input ? 'food' : 'waste'
      for (const [speciesId, count] of species) {
        if (hasCurve && speciesId === (input ? from : to)) continue
        const isInternal = internal.has(speciesId)
        const label = names.get(speciesId) ?? speciesId
        const speciesNode = isInternal ? speciesKey(speciesId) : JSON.stringify([role, id, speciesId])
        const [source, target] = input ? [speciesNode, nodeId] : [nodeId, speciesNode]
        if (!isInternal) {
          boundary.push({
            data: {
              id: speciesNode,
              label,
              color: pacColors[role],
              help: label + (input ? '. Food consumed in ' : '. Waste produced in ') + equation + '.',
            },
            classes: 'pac-node pac-boundary pac-' + role,
          })
          hasFood ||= input
          hasWaste ||= !input
        }
        edges.push({
          data: {
            id: JSON.stringify(['link', id, side, speciesId]),
            source,
            target,
            label: count > 1 ? String(count) : '',
            color: isInternal ? '#a5b8ce' : pacColors[role],
            width,
            help: equation + '. ' + label + ' stoichiometry ' + count + fluxHelp,
          },
          classes:
            'pac-flow ' +
            (input ? 'pac-to-junction' : 'pac-from-junction') +
            (isInternal ? (input ? ' pac-incoming' : '') : ' pac-boundary-flow'),
        })
      }
    }
    for (const [j, species] of boundary.entries()) {
      const offset = (j - (boundary.length - 1) / 2) * 90
      const { x, y } = outward
      species.position = { x: (radius + 94) * x - offset * y, y: (radius + 94) * y + offset * x }
      nodes.push(species)
    }
  }

  return {
    elements: [...nodes, ...edges],
    hasFood,
    hasWaste,
  }
}
