<script lang="ts">
  import { onDestroy } from 'svelte'
  import { selectionMode, type SelectionMode } from './list-selection'

  let {
    name,
    field,
    maxLength,
    detail,
    accessibleName,
    class: rowClass,
    help,
    pressed,
    select,
    activate,
    coversRow,
    rename,
    dragStart,
  }: {
    name: string
    field: string
    maxLength?: number
    detail?: string
    accessibleName?: string
    class?: string
    help?: string
    pressed?: boolean
    select?: (mode: SelectionMode) => void
    activate?: () => void
    coversRow?: () => boolean
    rename: (name: string) => void
    dragStart?: (event: DragEvent) => void
  } = $props()

  let button = $state<HTMLButtonElement>()
  let editorHeight = $state<number>()
  let navigation: ReturnType<typeof setTimeout> | undefined
  const hint = 'Double-click or press F2 to rename.'

  function start() {
    clearTimeout(navigation)
    if (editorHeight === undefined) {
      editorHeight = button?.offsetHeight ?? 0
      select?.('single')
    }
  }

  function focusInput(input: HTMLInputElement) {
    input.focus({ preventScroll: true })
    input.select()
  }

  function finish(input: HTMLInputElement, commit: boolean, refocus = false) {
    if (editorHeight === undefined) return
    editorHeight = undefined
    const value = input.value.trim()
    if (commit && value && value !== name) rename(value)
    if (refocus) queueMicrotask(() => button?.focus({ preventScroll: true }))
  }

  onDestroy(() => clearTimeout(navigation))
</script>

{#if editorHeight !== undefined}
  <input
    class="name-editor"
    type="text"
    aria-label={field}
    maxlength={maxLength}
    style:min-height={editorHeight ? editorHeight + 'px' : undefined}
    value={name}
    data-help="Enter to save. Escape to cancel."
    {@attach focusInput}
    onblur={(event) => finish(event.currentTarget, true)}
    onkeydown={(event) => {
      if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return
      event.preventDefault()
      finish(event.currentTarget, event.key === 'Enter', true)
    }}
  />
{:else}
  <button
    type="button"
    class={['editable-name', select ? 'row' : 'heading-name', rowClass]}
    aria-label={accessibleName}
    aria-pressed={pressed}
    aria-keyshortcuts={select ? 'F2 Delete Backspace' : 'F2'}
    data-help={help ? help + ' ' + hint : hint}
    draggable={!!dragStart}
    ondragstart={dragStart}
    bind:this={button}
    onclick={(event) => {
      clearTimeout(navigation)
      if (!select) {
        if (!event.detail) start()
        return
      }
      const mode = selectionMode(event)
      select(mode)
      if (mode !== 'single' || !activate) return
      // In a shared tab group, switching tabs would hide the second click.
      if (event.detail === 1 && coversRow?.()) {
        navigation = setTimeout(() => {
          if (pressed && button?.getClientRects().length) activate()
        }, 400)
      } else if (event.detail < 2) activate()
    }}
    ondblclick={(event) => {
      if (selectionMode(event) === 'single') start()
    }}
    onkeydown={(event) => {
      if (event.key !== 'F2') return
      event.preventDefault()
      start()
    }}
  >
    <b>{name}</b>
    {#if detail}<span>{detail}</span>{/if}
  </button>
{/if}
