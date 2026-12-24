export function openPopover(menu: HTMLElement, trigger: HTMLElement) {
  trigger.focus({ preventScroll: true })
  menu.showPopover()
  const rect = trigger.getBoundingClientRect()
  const viewport = trigger.ownerDocument.documentElement
  const top =
    rect.bottom + menu.offsetHeight + 4 > viewport.clientHeight
      ? rect.top - menu.offsetHeight - 4
      : rect.bottom + 4
  menu.style.top = Math.max(4, top) + 'px'
  menu.style.left =
    Math.max(4, Math.min(rect.right - menu.offsetWidth, viewport.clientWidth - menu.offsetWidth - 4)) +
    'px'
}
