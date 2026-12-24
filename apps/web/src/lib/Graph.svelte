<script lang="ts">
  import type { Model } from '@core/contracts/types'
  import type { Core, ElementDefinition, Position } from 'cytoscape'
  import { onMount } from 'svelte'
  import type { SelectionMode } from './list-selection'

  const cameraMotion = { duration: 180, easing: 'ease-out' } as const

  let {
    model,
    choose,
    selection,
    colors,
    reactionNames,
    describe,
  }: {
    model: Model
    choose: (id: string, mode?: SelectionMode) => void
    selection: string[]
    colors: Record<string, string>
    reactionNames: Map<string, string>
    describe: (help: string) => void
  } = $props()
  let el: HTMLDivElement
  let graph = $state.raw<Core>()
  let topology = ''
  let needsLayout = false
  let hasLayout = false
  let reduced: MediaQueryList
  let wheelZoom: { target: number; pointer: Position; time: number; frame: number } | undefined

  function stopCamera() {
    if (wheelZoom) cancelAnimationFrame(wheelZoom.frame)
    wheelZoom = undefined
    graph?.stop(true)
  }

  function animateWheelZoom(time: number) {
    if (!graph || !wheelZoom) return
    const { target, pointer } = wheelZoom
    // Ease toward the latest target at the same rate even when the frame rate varies.
    const elapsed = Math.max(0, time - wheelZoom.time)
    const remaining = Math.log(target / graph.zoom()) * Math.exp(-elapsed / 30)
    if (Math.abs(remaining) < 0.001) {
      graph.zoom({ level: target, renderedPosition: pointer })
      wheelZoom = undefined
    } else {
      graph.zoom({ level: target / Math.exp(remaining), renderedPosition: pointer })
      wheelZoom.time = time
      wheelZoom.frame = requestAnimationFrame(animateWheelZoom)
    }
  }

  function zoomWithWheel(event: WheelEvent) {
    const { deltaMode, deltaY } = event
    if (!graph || !deltaY) return
    // Handle the wheel before Cytoscape applies its immediate zoom. Touch gestures still use Cytoscape.
    event.preventDefault()
    event.stopImmediatePropagation()
    if (event.buttons) return

    let pixels = deltaY
    if (deltaMode === WheelEvent.DOM_DELTA_LINE) pixels *= 16
    if (deltaMode === WheelEvent.DOM_DELTA_PAGE) pixels *= el.clientHeight
    const delta = Math.max(-400, Math.min(400, pixels))
    const zoom = Math.max(
      graph.minZoom(),
      Math.min(graph.maxZoom(), (wheelZoom?.target ?? graph.zoom()) * Math.exp(-delta * 0.002)),
    )
    const bounds = el.getBoundingClientRect()
    const pointer = {
      x: event.clientX - bounds.left,
      y: event.clientY - bounds.top,
    }
    if (reduced.matches) {
      stopCamera()
      graph.zoom({ level: zoom, renderedPosition: pointer })
    } else if (wheelZoom) {
      wheelZoom.target = zoom
      wheelZoom.pointer = pointer
    } else if (zoom !== graph.zoom()) {
      graph.stop(true)
      wheelZoom = {
        target: zoom,
        pointer,
        time: performance.now(),
        frame: requestAnimationFrame(animateWheelZoom),
      }
    }
  }

  function frame(event: KeyboardEvent) {
    if (
      event.key.toLowerCase() !== 'f' ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      !graph ||
      !el.clientHeight ||
      event.defaultPrevented ||
      event.isComposing ||
      event.repeat
    )
      return
    const origin = event.target
    if (
      !(origin instanceof Element) ||
      origin.closest(
        'input, textarea, select, [contenteditable]:not([contenteditable=false]), :popover-open',
      )
    )
      return
    event.preventDefault()
    stopCamera()
    const eles = graph.elements()
    if (reduced.matches) graph.fit(eles, 48)
    else graph.animate({ fit: { eles, padding: 48 }, ...cameraMotion })
  }

  function layout() {
    if (!graph || !needsLayout || !el.clientWidth || !el.clientHeight) return
    needsLayout = false
    stopCamera()
    // A docked tab can become visible before its resize observer updates Cytoscape.
    graph.resize()
    graph
      .layout({
        name: 'breadthfirst',
        directed: true,
        padding: 48,
        animate: hasLayout && !reduced.matches,
        animationDuration: cameraMotion.duration,
        animationEasing: cameraMotion.easing,
      })
      .run()
    hasLayout = true
  }

  onMount(() => {
    let alive = true
    const focus = () => {
      if (wheelZoom) stopCamera()
      el.focus({ preventScroll: true })
    }
    el.addEventListener('pointerdown', focus)
    el.addEventListener('wheel', zoomWithWheel, { capture: true, passive: false })
    window.addEventListener('keydown', frame)
    reduced = matchMedia('(prefers-reduced-motion: reduce)')
    const observer = new ResizeObserver(() => {
      graph?.resize()
      layout()
    })
    observer.observe(el)
    void import('cytoscape').then(({ default: createGraph }) => {
      if (!alive) return
      graph = createGraph({
        container: el,
        layout: { name: 'preset' },
        minZoom: 0.001,
        maxZoom: 2,
        boxSelectionEnabled: false,
        autounselectify: true,
        style: [
          {
            selector: 'node',
            style: {
              'background-color': '#3f9486',
              'border-width': 1,
              'border-color': '#7bd4c4',
              label: 'data(label)',
              color: '#eaf2f8',
              'font-size': 14,
              'text-margin-y': -9,
            },
          },
          {
            selector: 'node[color]',
            style: { 'background-color': 'data(color)', 'border-color': 'data(color)' },
          },
          {
            selector: '.reaction',
            style: {
              shape: 'round-rectangle',
              'background-color': '#af754a',
              'border-color': '#f3b07b',
              width: 25,
              height: 25,
            },
          },
          { selector: 'node.inspected', style: { 'border-width': 4, 'border-color': '#dffdf5' } },
          {
            selector: 'edge',
            style: {
              'curve-style': 'bezier',
              'line-color': '#63768a',
              'target-arrow-color': '#63768a',
              'target-arrow-shape': 'triangle',
              label: 'data(label)',
              color: '#b2c2d0',
              'text-background-color': '#141a23',
              'text-background-opacity': 1,
              'font-size': 12,
            },
          },
          {
            selector: 'edge[?reversible]',
            style: { 'source-arrow-shape': 'triangle', 'source-arrow-color': '#63768a' },
          },
        ],
      })
      graph.on('tap', 'node', (event) => {
        const input = event.originalEvent
        choose(
          event.target.id(),
          input?.ctrlKey || input?.metaKey || input?.shiftKey ? 'toggle' : 'single',
        )
      })
      graph.on('mouseover', 'node, edge', ({ target }) => {
        if (target.isNode()) {
          const label = target.data('label')
          describe(
            target.hasClass('reaction')
              ? 'Reaction ' + label + '. Select to inspect its rates and participants.'
              : label + ' (' + target.id() + '). Select to inspect its concentrations and rates.',
          )
        } else {
          describe(
            target.source().data('label') +
              ' → ' +
              target.target().data('label') +
              '. Reaction connection.',
          )
        }
      })
      graph.on('mouseout', 'node, edge', () => describe(''))
    })
    return () => {
      alive = false
      el.removeEventListener('pointerdown', focus)
      el.removeEventListener('wheel', zoomWithWheel, true)
      window.removeEventListener('keydown', frame)
      observer.disconnect()
      stopCamera()
      graph?.destroy()
      describe('')
    }
  })

  $effect(() => {
    if (!graph) return
    const elements: ElementDefinition[] = [
      ...model.species.map((item) => ({
        data: { id: item.id, label: item.name, color: colors[item.id] },
      })),
      ...model.reactions.flatMap((item) => [
        { data: { id: item.id, label: reactionNames.get(item.id) || item.id }, classes: 'reaction' },
        ...[item.left, item.right].flatMap((side, i) =>
          [...new Set(side)].map((id) => {
            const count = side.filter((entry) => entry === id).length
            return {
              data: {
                id: JSON.stringify([item.id, i, id]),
                source: i ? item.id : id,
                target: i ? id : item.id,
                label: count > 1 ? String(count) : '',
                reversible: item.reverse > 0,
              },
            }
          }),
        ),
      ]),
    ]
    const currentTopology = JSON.stringify(elements.map(({ data }) => data.id))
    if (topology !== currentTopology) {
      graph.json({ elements })
      topology = currentTopology
      needsLayout = true
      layout()
    } else {
      graph.batch(() => {
        for (const { data } of elements) {
          const element = graph!.getElementById(data.id!)
          if (element.data('label') !== data.label) element.data('label', data.label)
          if (element.data('color') !== data.color) element.data('color', data.color)
          if (element.data('reversible') !== data.reversible) element.data('reversible', data.reversible)
        }
      })
    }
    const selected = new Set(selection)
    graph.nodes().forEach((node) => {
      node.toggleClass('inspected', selected.has(node.id()))
    })
  })
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex (The Cytoscape viewport is keyboard interactive.) -->
<div
  class="network-canvas"
  bind:this={el}
  role="application"
  tabindex="0"
  aria-label="Interactive reaction network graph"
  aria-keyshortcuts="F"
  data-help="Scroll over the graph to zoom. Press F to frame all species and reactions."
></div>
