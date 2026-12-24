<script lang="ts">
  import { ChevronRight } from '@lucide/svelte'
  import { onMount, type Snippet } from 'svelte'
  import { slide } from 'svelte/transition'

  let { label, open = false, children }: { label: string; open?: boolean; children: Snippet } = $props()
  let expanded = $state(false)
  let reduced = $state(false)
  const id = $props.id()

  onMount(() => {
    expanded = open
    const media = matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => (reduced = media.matches)
    sync()
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  })
</script>

<button
  class="disclosure"
  aria-expanded={expanded}
  aria-controls={id}
  onclick={() => (expanded = !expanded)}><ChevronRight />{label}</button
>
<div {id} inert={!expanded}>
  {#if expanded}
    <div transition:slide={{ duration: reduced ? 0 : 185 }} class="disclosure-body">
      {@render children()}
    </div>
  {/if}
</div>
