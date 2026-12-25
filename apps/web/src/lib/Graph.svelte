<script lang="ts">
  import type { Model } from '@core/contracts/types'
  import type { ElementDefinition } from 'cytoscape'
  import type { SelectionMode } from './list-selection'
  import NetworkGraph from './NetworkGraph.svelte'
  import { reactionEquation } from './reaction-equation'

  let {
    model,
    choose,
    selection,
    colors,
    excluded,
    activeReactions,
    describe,
  }: {
    model: Model
    choose: (id: string, mode?: SelectionMode) => void
    selection: string[]
    colors: Record<string, string>
    excluded: ReadonlySet<string>
    activeReactions: ReadonlySet<string>
    describe: (help: string) => void
  } = $props()

  const elements = $derived.by<ElementDefinition[]>(() => [
    ...model.species.map(({ id, name }) => ({
      data: {
        id,
        label: name,
        color: colors[id],
        excluded: excluded.has(id),
        help: name + ' (' + id + '). Select to inspect its concentrations and rates.',
      },
    })),
    ...model.reactions.flatMap(({ id, left, right, reverse }) => {
      const label = reactionEquation(left, right, reverse > 0)
      return [
        {
          data: {
            id,
            label,
            excluded: !activeReactions.has(id),
            help: label + '. Select to inspect its rates and participants.',
          },
          classes: 'reaction',
        },
        ...[left, right].flatMap((side, i) =>
          [...new Set(side)].map((species) => {
            const count = side.filter((entry) => entry === species).length
            return {
              data: {
                id: JSON.stringify([id, i, species]),
                source: i ? id : species,
                target: i ? species : id,
                label: count > 1 ? String(count) : '',
                reversible: reverse > 0,
                help: label + '. Reaction connection.',
              },
            }
          }),
        ),
      ]
    }),
  ])
</script>

<NetworkGraph {elements} {choose} {selection} {describe} label="Interactive reaction network graph" />
