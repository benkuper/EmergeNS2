<script lang="ts">
  import type { Snippet } from 'svelte'

  type View = { id: string; label: string; content: Snippet<[string]>; className?: string }
  let {
    label,
    views,
    selected = $bindable(),
    actions,
    inline = false,
  }: { label: string; views: View[]; selected?: string; actions?: Snippet; inline?: boolean } = $props()

  const uid = $props.id()
  const active = $derived(views.find((view) => view.id === selected) ?? views[0])
  let visited = $state<string[]>([])

  $effect(() => {
    const mounted = views.filter((view) => view === active || visited.includes(view.id))
    const ids = mounted.map((view) => view.id)
    if (ids.length !== visited.length || ids.some((id, i) => id !== visited[i])) visited = ids
  })

  function navigate(event: KeyboardEvent, index: number) {
    let next: number
    switch (event.key) {
      case 'ArrowLeft':
        next = (index - 1 + views.length) % views.length
        break
      case 'ArrowRight':
        next = (index + 1) % views.length
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = views.length - 1
        break
      default:
        return
    }
    event.preventDefault()
    selected = views[next].id
    document.getElementById(`${uid}-tab-${selected}`)?.focus()
  }
</script>

<div class={['panel-views', { 'inline-views': inline }]}>
  <div class="panel-view-bar">
    <div class="panel-view-tabs" role="tablist" aria-label={label}>
      {#each views as view, index (view.id)}
        <button
          type="button"
          id={`${uid}-tab-${view.id}`}
          role="tab"
          aria-controls={`${uid}-view-${view.id}`}
          aria-selected={view === active}
          tabindex={view === active ? 0 : -1}
          title={view.label}
          onclick={() => (selected = view.id)}
          onkeydown={(event) => navigate(event, index)}><span>{view.label}</span></button
        >
      {/each}
    </div>
    {@render actions?.()}
  </div>
  {#each views as view (view.id)}
    <div
      id={`${uid}-view-${view.id}`}
      class={['panel-subview', view.className]}
      role="tabpanel"
      aria-labelledby={`${uid}-tab-${view.id}`}
      tabindex="0"
      hidden={view !== active}
    >
      {#if view === active || visited.includes(view.id)}
        {@render view.content(view.id)}
      {/if}
    </div>
  {/each}
</div>
