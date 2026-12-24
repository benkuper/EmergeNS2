const panelHelp: Record<string, string> = {
  Species: 'Manage species, starting concentrations, and display colors.',
  Reactions: 'Manage reactions and inspect their rates and participants.',
  Runs: 'Open or remove local copies of recorded runs.',
  Model: 'Explore the reaction graph and configure network generation or scheduled feeds.',
  Results: 'View concentrations, replay samples, and export run data.',
  RACs: 'View realized autocatalytic cores and their activity over time.',
  Studies: 'Analyze steady states, candidate cores, and parameter studies.',
  Extensions: 'Install local extensions or run a command on the selection.',
  Inspector: 'Inspect the selected species, reaction, or run.',
  Simulation: 'Configure the simulation method, timing, and output.',
}

function labelText(element: Element) {
  const copy = element.cloneNode(true) as Element
  copy
    .querySelectorAll('input, select, textarea, svg, [aria-hidden=true]')
    .forEach((child) => child.remove())
  return copy.textContent?.replace(/\s+/g, ' ').trim() ?? ''
}

function description(root: HTMLElement, target: EventTarget | null) {
  if (!(target instanceof Element) || !root.contains(target)) return ''
  const explicit = target.closest<HTMLElement>('[data-help]')
  if (explicit?.dataset.help) return explicit.dataset.help
  const control = target.closest<HTMLElement>(
    'a, button, input, select, textarea, label, summary, progress, th, td, [role=tab], [role=button], [role=menuitem]',
  )
  if (!control) return ''
  const linked = 'labels' in control && control.labels instanceof NodeList ? control.labels[0] : null
  const label =
    control.getAttribute('aria-label') ||
    control.title ||
    labelText(linked instanceof Element ? linked : control)
  if (!label) return ''
  if (control instanceof HTMLTableCellElement && control.tagName === 'TD') {
    const table = control.closest('table')
    const heading = table?.tHead?.rows[0]?.cells[control.cellIndex]
    return heading ? labelText(heading) + ' · ' + label : label
  }
  if (control.matches('[role=tab]')) return panelHelp[label] ?? 'Open the ' + label + ' panel.'
  if (control.matches('select')) return 'Choose ' + label + '.'
  if (control.matches('input:not([type=checkbox]), textarea')) return 'Edit ' + label + '.'
  if (control.matches('summary')) return 'Expand or collapse ' + label + '.'
  return label
}

export function trackHelp(root: HTMLElement, update: (help: string) => void) {
  let pointer: EventTarget | null = null
  let focus: EventTarget | null = null
  let active = true
  let pending = false
  function refresh() {
    if (pending) return
    pending = true
    queueMicrotask(() => {
      pending = false
      if (active) update(description(root, pointer) || description(root, focus))
    })
  }
  const over = (event: PointerEvent) => {
    pointer = event.target
    refresh()
  }
  const out = (event: PointerEvent) => {
    pointer = event.relatedTarget
    refresh()
  }
  const focusIn = (event: FocusEvent) => {
    focus = event.target
    refresh()
  }
  const focusOut = (event: FocusEvent) => {
    focus = event.relatedTarget
    refresh()
  }
  root.addEventListener('pointerover', over)
  root.addEventListener('pointerout', out)
  root.addEventListener('focusin', focusIn)
  root.addEventListener('focusout', focusOut)
  return () => {
    active = false
    root.removeEventListener('pointerover', over)
    root.removeEventListener('pointerout', out)
    root.removeEventListener('focusin', focusIn)
    root.removeEventListener('focusout', focusOut)
  }
}
