import {
  createDockview,
  themeCatppuccinMochaSpaced,
  type DockviewApi,
  type DockviewGroupPanel,
  type SerializedDockview,
} from 'dockview'
import 'dockview/dist/styles/dockview.css'
import { openPopover } from './popover'

export const panelTitles = {
  network: 'Entities',
  reactions: 'Reactions',
  runs: 'Runs',
  model: 'Model',
  results: 'Results',
  studies: 'Studies',
  extensions: 'Extensions',
  inspector: 'Inspector',
  simulation: 'Simulation',
}
export type Panel = keyof typeof panelTitles
const editors: Panel[] = ['model', 'results', 'studies', 'extensions']

export function createWorkspace(
  host: HTMLElement,
  render: (panel: Panel, target: HTMLElement) => () => void,
) {
  const narrow = matchMedia('(max-width: 820px)')
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const dock = createDockview(host, {
    theme: {
      ...themeCatppuccinMochaSpaced,
      gap: 6,
      tabAnimation: motion.matches ? 'default' : 'smooth',
    },
    floatingGroupBounds: 'boundedWithinViewport',
    dndStrategy: 'pointer',
    noPanelsOverlay: 'emptyGroup',
    createRightHeaderActionComponent: (group) => panelPicker(group),
    createComponent: ({ name }) => {
      if (name === 'racs') return { element: document.createElement('div'), init() {} }
      if (!Object.hasOwn(panelTitles, name)) throw Error('Unknown workbench panel')
      const element = document.createElement('div')
      element.className = 'panel-content'
      element.dataset.panel = name
      let dispose: (() => void) | undefined
      return {
        element,
        init: () => (dispose = render(name as Panel, element)),
        dispose: () => dispose?.(),
        onShow: () => {
          if (!motion.matches) element.animate([{ opacity: 0.6 }, { opacity: 1 }], 150)
        },
      }
    },
    createWatermarkComponent: () => {
      const element = document.createElement('div')
      element.className = 'dock-empty'
      return {
        element,
        init({ group }) {
          if (group) element.textContent = 'Add a panel with +.'
          else element.append(panelPicker().element)
        },
      }
    },
  })

  const storageKey = (version: 1 | 2 | 3 | 4 = 4) =>
    'emergens-workspace-v' + version + '-' + (narrow.matches ? 'compact' : 'wide')
  const panel = (id: Panel) => dock.getPanel(id)
  const mainPanel = () => editors.map(panel).find((item) => item?.group.api.location.type === 'grid')
  let loading = true
  let key = storageKey()
  let saveTimer: ReturnType<typeof setTimeout>
  function save() {
    clearTimeout(saveTimer)
    if (loading) return
    try {
      localStorage.setItem(key, JSON.stringify(dock.toJSON()))
    } catch {
      // The workspace remains usable when browser storage is unavailable.
    }
  }

  function add(id: Panel, inactive = false, group?: DockviewGroupPanel) {
    const main = mainPanel()
    const network = panel('network')
    const simulation = panel('simulation')
    const runs = panel('runs')
    const compact = narrow.matches
    const runSettings = id === 'simulation' || id === 'runs'
    const runTab = id === 'runs' ? simulation : id === 'simulation' ? runs : undefined
    const tabGroup = group ?? (compact ? undefined : runTab?.group)
    const adjacent = id === 'inspector' ? (simulation ?? runs) : panel('inspector')
    const right = id === 'inspector' || runSettings
    const anchor = main ?? dock.activePanel
    const position =
      compact && anchor
        ? { referencePanel: anchor, direction: 'within' as const }
        : id === 'network'
          ? { referencePanel: main, direction: 'left' as const }
          : id === 'reactions' && network
            ? { referencePanel: network, direction: 'below' as const }
            : right
              ? adjacent
                ? {
                    referencePanel: adjacent,
                    direction: id === 'inspector' ? ('above' as const) : ('below' as const),
                  }
                : { referencePanel: main, direction: 'right' as const }
              : main
                ? { referencePanel: main, direction: 'within' as const }
                : undefined

    return dock.addPanel({
      id,
      component: id,
      title: panelTitles[id],
      position: tabGroup ? { referenceGroup: tabGroup, direction: 'within' } : position,
      inactive,
      initialWidth: tabGroup ? undefined : id === 'network' ? 286 : right ? 270 : undefined,
      initialHeight:
        tabGroup || compact
          ? undefined
          : runSettings
            ? Math.round(host.clientHeight * 0.47)
            : id === 'reactions'
              ? Math.round(host.clientHeight * 0.35)
              : undefined,
      minimumWidth: compact ? 130 : 175,
      minimumHeight: 125,
    })
  }

  function restore(reset = false) {
    loading = true
    dock.clear()
    let restored = false
    try {
      const stored = reset ? null : localStorage.getItem(key)
      const recent = !stored && !reset ? localStorage.getItem(storageKey(3)) : null
      const previous =
        !stored && !recent && !reset
          ? (localStorage.getItem(storageKey(2)) ?? localStorage.getItem(storageKey(1)))
          : null
      const layout = stored ?? recent ?? previous
      if (layout) {
        dock.fromJSON(JSON.parse(layout) as SerializedDockview)
        const obsolete = dock.getPanel('racs')
        if (obsolete) {
          const wasActive = dock.activePanel === obsolete
          const results = panel('results') ?? add('results', !wasActive, obsolete.group)
          dock.removePanel(obsolete)
          if (wasActive) results.api.setActive()
        }
        const entities = panel('network')
        entities?.api.setTitle(panelTitles.network)
        if (previous) {
          const shared = entities && entities.group.panels.length > 1 ? entities.group : undefined
          if (!panel('reactions')) add('reactions', true, shared)
          if (!panel('runs')) add('runs', true, shared)
        }
        restored = true
      }
    } catch {
      dock.clear()
    }
    if (!restored) {
      for (const id of editors) add(id, id !== 'model')
      add('network', true)
      add('reactions', true)
      if (narrow.matches) add('runs', true)
      add('inspector', true)
      add('simulation', true)
      if (!narrow.matches) add('runs', true)
      panel('model')?.api.setActive()
    }
    loading = false
  }

  function panelPicker(group?: DockviewGroupPanel) {
    const element = document.createElement('div')
    element.className = 'panel-picker'
    const trigger = document.createElement('button')
    trigger.type = 'button'
    trigger.className = 'icon-button add-panel'
    trigger.title = 'Add panel'
    trigger.setAttribute('aria-label', 'Add panel')
    trigger.setAttribute('aria-expanded', 'false')
    trigger.dataset.help = 'Open a panel or move an open panel into this tab group.'
    trigger.textContent = '+'

    const menu = document.createElement('div')
    menu.className = 'panel-options'
    menu.id = 'panel-options-' + (group?.id ?? 'workspace')
    menu.setAttribute('role', 'group')
    menu.setAttribute('aria-label', 'Available panels')
    menu.popover = 'auto'
    trigger.setAttribute('aria-controls', menu.id)
    menu.addEventListener('toggle', () => {
      trigger.setAttribute('aria-expanded', String(menu.matches(':popover-open')))
    })
    element.append(trigger, menu)

    function option(label: string, action: () => void) {
      const button = element.ownerDocument.createElement('button')
      button.type = 'button'
      button.textContent = label
      button.onclick = () => {
        menu.hidePopover()
        action()
      }
      return button
    }

    trigger.onclick = () => {
      if (menu.matches(':popover-open')) {
        menu.hidePopover()
        return
      }
      const items = (Object.keys(panelTitles) as Panel[]).map((id) => {
        const existing = panel(id)
        const choice = option(panelTitles[id], () => {
          const item = panel(id) ?? add(id, false, group)
          if (group && item.group !== group) item.api.moveTo({ group, position: 'center' })
          item.api.setActive()
        })
        if (existing) {
          const status = element.ownerDocument.createElement('small')
          status.textContent = group && existing.group !== group ? 'Move here' : 'Open'
          status.setAttribute('aria-hidden', 'true')
          choice.append(status)
        }
        return choice
      })
      menu.replaceChildren(...items)
      openPopover(menu, trigger)
      items[0]?.focus({ preventScroll: true })
    }
    return { element, init() {}, dispose: () => element.remove() }
  }

  function resizeMode() {
    save()
    key = storageKey()
    dock.updateOptions({ disableDnd: narrow.matches })
    restore()
  }

  dock.updateOptions({ disableDnd: narrow.matches })
  restore()
  const layout = dock.onDidLayoutChange(() => {
    clearTimeout(saveTimer)
    if (!loading) saveTimer = setTimeout(save, 180)
  })
  let rightColumn: { group: DockviewGroupPanel; width: number; navigatorOpen: boolean } | undefined
  const beforeLayout = dock.onWillMutateLayout(({ kind }) => {
    rightColumn = undefined
    if (loading || narrow.matches || (kind !== 'add' && kind !== 'remove')) return
    const navigator = panel('network')?.group
    const center = panel('model')?.group
    const right = panel('simulation')?.group ?? panel('inspector')?.group
    if (!center || !right || center.api.location.type !== 'grid' || right.api.location.type !== 'grid')
      return
    const x = (group: DockviewGroupPanel) =>
      group.element.parentElement?.getBoundingClientRect().left ?? 0
    if (
      x(right) <= x(center) ||
      (navigator && (navigator.panels.length > 1 || x(navigator) >= x(center)))
    )
      return
    rightColumn = { group: right, width: right.width, navigatorOpen: !!navigator }
  })
  const afterLayout = dock.onDidMutateLayout(() => {
    if (rightColumn && rightColumn.navigatorOpen !== !!panel('network')) {
      rightColumn.group.api.setSize({ width: rightColumn.width })
    }
    rightColumn = undefined
  })
  const animation = animateGroups(dock, host, () => !loading && !motion.matches)
  narrow.addEventListener('change', resizeMode)
  window.addEventListener('pagehide', save)

  return {
    show(id: Panel, activate = true) {
      const item = panel(id) ?? add(id, !activate)
      if (activate) item.api.setActive()
    },
    sharesGroup(source: Panel, destination: Panel) {
      const group = panel(source)?.group
      const item = panel(destination)
      if (!group) return false
      if (item) return item.group === group
      if (narrow.matches) return (mainPanel() ?? dock.activePanel)?.group === group
      return editors.includes(destination) && mainPanel()?.group === group
    },
    reset() {
      restore(true)
      save()
    },
    dispose() {
      save()
      window.removeEventListener('pagehide', save)
      narrow.removeEventListener('change', resizeMode)
      layout.dispose()
      beforeLayout.dispose()
      afterLayout.dispose()
      animation()
      dock.dispose()
    },
  }
}

function animateGroups(dock: DockviewApi, host: HTMLElement, enabled: () => boolean) {
  const before = new Map<string, { rect: DOMRect; ghost?: HTMLElement }>()
  const running = new Map<HTMLElement, Animation>()
  const options = { duration: 180, easing: 'cubic-bezier(.2,.7,.25,1)' }
  const will = dock.onWillMutateLayout(({ kind }) => {
    before.clear()
    if (!enabled()) return
    for (const { id, element, panels } of dock.groups) {
      const rect = element.getBoundingClientRect()
      if (!rect.width || !rect.height) continue
      before.set(id, {
        rect,
        ghost:
          kind === 'remove' && panels.length === 1
            ? (element.cloneNode(false) as HTMLElement)
            : undefined,
      })
    }
    for (const animation of running.values()) animation.cancel()
    running.clear()
  })
  const did = dock.onDidMutateLayout(() => {
    if (!enabled()) return
    for (const { id, element } of dock.groups) {
      const old = before.get(id)?.rect
      before.delete(id)
      const rect = element.getBoundingClientRect()
      if (!rect.width || !rect.height) continue
      if (
        old &&
        old.x === rect.x &&
        old.y === rect.y &&
        old.width === rect.width &&
        old.height === rect.height
      )
        continue
      const animation = element.animate(
        old
          ? [
              {
                transformOrigin: 'top left',
                transform: `translate(${old.x - rect.x}px,${old.y - rect.y}px) scale(${old.width / rect.width},${old.height / rect.height})`,
              },
              { transformOrigin: 'top left', transform: 'none' },
            ]
          : [
              { opacity: 0, scale: '0.985' },
              { opacity: 1, scale: '1' },
            ],
        options,
      )
      running.set(element, animation)
      animation.onfinish = () => running.delete(element)
    }
    for (const { rect, ghost } of before.values()) {
      if (!ghost) continue
      ghost.inert = true
      ghost.classList.add('dock-ghost')
      Object.assign(ghost.style, {
        top: rect.top + 'px',
        left: rect.left + 'px',
        width: rect.width + 'px',
        height: rect.height + 'px',
      })
      host.querySelector('.' + themeCatppuccinMochaSpaced.className)?.append(ghost)
      ghost.animate([{ opacity: 1 }, { opacity: 0 }], options).onfinish = () => ghost.remove()
    }
    before.clear()
  })
  return () => {
    will.dispose()
    did.dispose()
    for (const animation of running.values()) animation.cancel()
  }
}
