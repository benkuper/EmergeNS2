<script lang="ts">
  let {
    label,
    name = label,
    value,
    type = 'text',
    update,
    help,
    compact = false,
  }: {
    label: string
    name?: string
    value: string | number
    type?: 'text' | 'number'
    update: (value: string, session: symbol) => string | void
    help?: string
    compact?: boolean
  } = $props()

  const id = $props.id()
  let draft = $state<string>()
  let error = $state<string | void>()
  let session = Symbol()

  function reset() {
    draft = undefined
    error = undefined
  }
</script>

<label class={compact ? 'visually-hidden' : 'field'} for={id} data-help={help}>{label}</label>
<input
  {id}
  aria-label={name}
  aria-invalid={!!error}
  aria-describedby={error ? id + '-error' : undefined}
  data-help={help}
  {type}
  step={type === 'number' ? 'any' : undefined}
  value={draft ?? value}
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
{#if error}
  <small class="field-error" id={id + '-error'} aria-live="polite">{error}</small>
{/if}
