<script lang="ts">
  import { Pipette } from '@lucide/svelte'
  import { colorSwatches, validColor } from './species-colors'
  import { openPopover } from './popover'

  let {
    name,
    color,
    change,
  }: { name: string; color: string | undefined; change: (color: string) => void } = $props()
  const id = $props.id()
  let menu: HTMLElement
  let expanded = $state(false)
  let hex = $state('')

  function toggle(trigger: HTMLButtonElement) {
    if (menu.matches(':popover-open')) menu.hidePopover()
    else {
      hex = color ?? ''
      openPopover(menu, trigger)
    }
  }
</script>

<button
  class={['icon-button species-color', { 'mixed-value': !color }]}
  style:--species-color={color}
  aria-label={'Color for ' + name}
  aria-describedby={color ? undefined : id + '-mixed'}
  aria-expanded={expanded}
  aria-controls={id}
  data-help={'Change the display color for ' + name + '.'}
  onclick={(event) => toggle(event.currentTarget)}
  >{#if color}<Pipette />{:else}<span aria-hidden="true">-</span>{/if}</button
>
{#if !color}<span class="visually-hidden" id={id + '-mixed'}>Colors differ</span>{/if}
<div
  {id}
  bind:this={menu}
  popover="auto"
  class="panel-options color-options"
  role="group"
  aria-label={'Color picker for ' + name}
  ontoggle={() => (expanded = menu.matches(':popover-open'))}
>
  <div class="color-swatches">
    {#each colorSwatches as swatch}
      <button
        class="color-swatch"
        style:--swatch={swatch}
        aria-label={swatch}
        aria-pressed={color?.toLowerCase() === swatch}
        data-help={'Set ' + name + ' to ' + swatch + '.'}
        onclick={() => {
          change(swatch)
          menu.hidePopover()
        }}
      ></button>
    {/each}
  </div>
  <div class="color-inputs">
    <input
      type="color"
      value={color ?? colorSwatches[0]}
      aria-label={'Custom color for ' + name}
      data-help="Choose a custom entity color."
      oninput={(event) => {
        hex = event.currentTarget.value
        change(hex)
      }}
    />
    <input
      aria-label={'Hex color for ' + name}
      data-help="Enter a six-digit hex color."
      value={hex}
      maxlength={7}
      placeholder={color ? undefined : '-'}
      aria-invalid={!!hex && !validColor(hex)}
      oninput={(event) => {
        hex = event.currentTarget.value
        if (validColor(hex)) change(hex.toLowerCase())
      }}
      onkeydown={(event) => {
        if (event.key === 'Enter' && validColor(hex)) menu.hidePopover()
      }}
    />
  </div>
</div>
