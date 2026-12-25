<script lang="ts">
  import { ChevronRight } from '@lucide/svelte'
  import { onMount, type Snippet } from 'svelte'
  import { slide } from 'svelte/transition'

  let {
    label,
    open = $bindable(false),
    children,
  }: { label: string; open?: boolean; children: Snippet } = $props()
  let reduced = $state(false)
  const id = $props.id()

  onMount(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => (reduced = media.matches)
    sync()
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  })
</script>

<button class="disclosure" aria-expanded={open} aria-controls={id} onclick={() => (open = !open)}
  ><ChevronRight />{label}</button
>
<div {id} inert={!open}>
  {#if open}
    <div transition:slide={{ duration: reduced ? 0 : 185 }} class="disclosure-body">
      {@render children()}
    </div>
  {/if}
</div>
