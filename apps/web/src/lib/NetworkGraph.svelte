<script lang="ts">
  import type { Core, ElementDefinition, Position } from 'cytoscape'
  import { onMount } from 'svelte'
  import type { SelectionMode } from './list-selection'

  const cameraMotion = { duration: 180, easing: 'ease-out' } as const

  let {
    elements,
    label,
    preset = false,
    choose,
    selection = [],
    describe,
  }: {
    elements: ElementDefinition[]
    label: string
    preset?: boolean
    choose?: (id: string, mode?: SelectionMode) => void
    selection?: string[]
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
    const viewport = origin instanceof Element && origin.closest('.network-canvas')
    if (
      !(origin instanceof Element) ||
      (viewport && viewport !== el) ||
      origin.closest(
        'input, textarea, select, [contenteditable]:not([contenteditable=false]), :popover-open',
      )
    )
      return
    event.preventDefault()
    stopCamera()
    const eles = graph.elements()
    const padding = preset ? 24 : 48
    if (reduced.matches) graph.fit(eles, padding)
    else graph.animate({ fit: { eles, padding }, ...cameraMotion })
  }

  function alignPacJunctions() {
    if (!graph) return
    for (const edge of graph.edges('.pac-reaction-curve')) {
      const midpoint = edge.midpoint()
      if (midpoint && Number.isFinite(midpoint.x) && Number.isFinite(midpoint.y)) {
        graph.getElementById(edge.data('junction')).position(midpoint)
      }
    }
  }

  function layout() {
    if (!graph || !needsLayout || !el.clientWidth || !el.clientHeight) return
    needsLayout = false
    stopCamera()
    // A docked tab can become visible before its resize observer updates Cytoscape.
    graph.resize()
    if (preset) {
      alignPacJunctions()
      graph.fit(graph.elements(), 24)
      return
    }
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
      if (preset) needsLayout = true
      if (needsLayout) layout()
      else graph?.resize()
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
          { selector: 'node[?excluded]', style: { color: '#aeb9c4' } },
          {
            selector: '.reaction',
            style: {
              shape: 'round-rectangle',
              'background-color': '#af754a',
              'border-color': '#f3b07b',
              width: 25,
              height: 25,
              'text-wrap': 'ellipsis',
              'text-max-width': '140px',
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
          {
            selector: '.pac-node',
            style: {
              'font-size': 15,
              'text-valign': 'bottom',
              'text-margin-y': 5,
              'text-wrap': 'wrap',
              'text-max-width': '118px',
              'text-background-color': '#141a23',
              'text-background-opacity': 1,
              'text-background-padding': '2px',
            },
          },
          {
            selector: '.pac-boundary',
            style: { shape: 'diamond', width: 23, height: 23 },
          },
          {
            selector: '.pac-single-species',
            style: {
              'text-valign': 'center',
              'text-halign': 'left',
              'text-margin-y': 0,
              'text-margin-x': -7,
            },
          },
          {
            selector: '.pac-junction',
            style: { width: 1, height: 1, opacity: 0, 'border-width': 0, events: 'no' },
          },
          {
            selector: '.pac-food',
            style: { 'border-color': '#b3e8c8' },
          },
          {
            selector: '.pac-waste',
            style: { 'border-color': '#e5d0fb' },
          },
          {
            selector: '.pac-flow',
            style: {
              'line-color': 'data(color)',
              'target-arrow-shape': 'none',
              'mid-target-arrow-color': 'data(color)',
              'mid-target-arrow-shape': 'triangle',
              'arrow-scale': 1.7,
              'text-margin-y': -11,
              width: 'data(width)',
            },
          },
          {
            selector: '.pac-reaction-curve',
            style: {
              'curve-style': 'unbundled-bezier',
              'edge-distances': 'node-position',
              'control-point-distances': 'data(bend)',
              'control-point-weights': 'data(weight)',
              'source-label': 'data(inputCount)',
              'target-label': 'data(outputCount)',
              'source-text-offset': 24,
              'target-text-offset': 24,
              'source-text-margin-y': -9,
              'target-text-margin-y': -9,
            },
          },
          {
            selector: '.pac-loop',
            style: {
              'curve-style': 'bezier',
              'control-point-step-size': (edge) => edge.data('bend'),
              'loop-direction': 'data(direction)',
              'loop-sweep': 'data(sweep)',
            },
          },
          { selector: '.pac-from-junction', style: { 'source-endpoint': 'inside-to-node' } },
          { selector: '.pac-to-junction', style: { 'target-endpoint': 'inside-to-node' } },
          { selector: '.pac-incoming', style: { 'mid-target-arrow-shape': 'none' } },
          {
            selector: '.pac-boundary-flow',
            style: {
              width: 1.25,
              'line-style': 'dashed',
              'line-dash-pattern': [5, 5],
            },
          },
        ],
      })
      if (preset) graph.on('position', 'node.pac-core-species', alignPacJunctions)
      graph.on('tap', 'node', (event) => {
        const input = event.originalEvent
        choose?.(
          event.target.id(),
          input?.ctrlKey || input?.metaKey || input?.shiftKey ? 'toggle' : 'single',
        )
      })
      graph.on('mouseover', 'node, edge', ({ target }) => {
        describe(
          target.data('help') ??
            (target.isEdge()
              ? target.source().data('label') +
                ' → ' +
                target.target().data('label') +
                '. Reaction connection.'
              : ''),
        )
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
          for (const [key, value] of Object.entries(data)) {
            if (element.data(key) !== value) element.data(key, value)
          }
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
  aria-label={label}
  aria-keyshortcuts="F"
  data-help="Scroll over the graph to zoom. Press F to frame all entities and reactions."
></div>
