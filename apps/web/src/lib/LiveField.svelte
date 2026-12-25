<script lang="ts">
  let {
    label,
    name = label,
    value,
    type = 'text',
    update,
    help,
    compact = false,
    mixed = false,
    dragValue,
  }: {
    label: string
    name?: string
    value: string | number | undefined
    type?: 'text' | 'number'
    update: (value: string, session: symbol) => string | void
    help?: string
    compact?: boolean
    mixed?: boolean
    dragValue?: number
  } = $props()

  const id = $props.id()
  let draft = $state<string>()
  let error = $state<string | void>()
  let session = Symbol()

  let drag: { id: number; x: number; start: number; session: symbol; moved: boolean } | undefined
  let dragging = $state(false)

  function startDrag(event: PointerEvent & { currentTarget: HTMLInputElement }) {
    if (dragValue === undefined || event.button !== 0 || !event.isPrimary) return
    drag = {
      id: event.pointerId,
      x: event.clientX,
      start: dragValue,
      session: Symbol(),
      moved: false,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function moveDrag(event: PointerEvent & { currentTarget: HTMLInputElement }) {
    if (!drag || drag.id !== event.pointerId) return
    const distance = event.clientX - drag.x
    if (!drag.moved && Math.abs(distance) < 3) return
    if (!drag.moved) {
      drag.moved = true
      event.currentTarget.blur()
      dragging = true
    }
    const next = Math.max(0, drag.start + distance * 0.001).toFixed(3)
    error = update(next, drag.session)
  }

  function endDrag(event: PointerEvent) {
    if (drag?.id !== event.pointerId) return
    drag = undefined
    dragging = false
  }

  function reset() {
    draft = undefined
    error = undefined
  }
</script>

<label class={compact ? 'visually-hidden' : 'field'} for={id} data-help={help}>{label}</label>
<input
  {id}
  class={{ 'mixed-value': mixed, scrubbable: dragValue !== undefined, dragging }}
  aria-label={name}
  aria-invalid={!!error}
  aria-describedby={error ? id + '-error' : mixed ? id + '-mixed' : undefined}
  data-help={help}
  {type}
  step={type === 'number' ? 'any' : undefined}
  value={draft ?? value ?? ''}
  placeholder={mixed ? '-' : undefined}
  onpointerdown={startDrag}
  onpointermove={moveDrag}
  onpointerup={endDrag}
  onpointercancel={endDrag}
  onlostpointercapture={endDrag}
  ondblclick={(event) => {
    if (dragValue !== undefined) event.currentTarget.select()
  }}
  onfocus={() => {
    session = Symbol()
    reset()
  }}
  oninput={(event) => {
    const input = event.currentTarget
    draft = input.value
    if (type === 'number' && !Number.isFinite(input.valueAsNumber)) {
      error = 'Enter a number.'
    } else {
      error = update(draft, session)
    }
  }}
  onblur={reset}
  onkeydown={(event) => {
    if (event.key === 'Escape' || event.key === 'Enter') event.currentTarget.blur()
  }}
/>
{#if mixed}<span class="visually-hidden" id={id + '-mixed'}>Values differ</span>{/if}
{#if error}
  <small class="field-error" id={id + '-error'} aria-live="polite">{error}</small>
{/if}


<style>
  input.scrubbable {
    cursor: ew-resize;
    touch-action: none;
  }

  input.scrubbable:focus {
    cursor: text;
  }

  input.scrubbable.dragging {
    cursor: ew-resize;
    user-select: none;
  }
</style>
