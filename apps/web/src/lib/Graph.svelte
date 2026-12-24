<script lang="ts">
  import type { Model } from '@core/contracts/types'
  let { model, choose }: { model: Model; choose: (id: string) => void } = $props()
  let el: HTMLDivElement
  $effect(() => {
    const m = model
    let dispose = () => {},
      alive = true
    import('cytoscape').then(({ default: cy }) => {
      if (!alive) return
      const graph = cy({
        container: el,
        elements: [
          ...m.species.map((s) => ({ data: { id: s.id, label: s.name } })),
          ...m.reactions.flatMap((r) => [
            { data: { id: r.id, label: r.id }, classes: 'reaction' },
            ...[r.left, r.right].flatMap((side, i) =>
              [...new Set(side)].map((id) => ({
                data: {
                  source: i ? r.id : id,
                  target: i ? id : r.id,
                  label: String(side.filter((x) => x === id).length),
                },
              })),
            ),
          ]),
        ],
        style: [
          {
            selector: 'node',
            style: {
              'background-color': '#067f72',
              label: 'data(label)',
              'font-size': 12,
              'text-margin-y': -5,
            },
          },
          { selector: '.reaction', style: { shape: 'rectangle', 'background-color': '#cb632e' } },
          {
            selector: 'edge',
            style: {
              'curve-style': 'bezier',
              'target-arrow-shape': 'triangle',
              label: 'data(label)',
              'text-background-color': 'white',
              'text-background-opacity': 1,
              'font-size': 12,
            },
          },
        ],
        layout: { name: 'breadthfirst', directed: true, padding: 40 },
      })
      graph.on('tap', 'node', (e) => choose(e.target.id()))
      dispose = () => graph.destroy()
    })
    return () => {
      alive = false
      dispose()
    }
  })
</script>

<div bind:this={el} style="height:380px"></div>
