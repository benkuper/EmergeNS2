<script module lang="ts">
  export const speciesDragType = 'application/x-emergens-species'
</script>

<script lang="ts">
  import { X } from '@lucide/svelte'
  import schema from '@core/contracts/model.schema.json'
  import type { Species } from '@core/contracts/types'

  let {
    label,
    ids,
    species,
    minimum,
    change,
  }: {
    label: string
    ids: string[] | undefined
    species: Species[]
    minimum: number
    change: (ids: string[]) => void
  } = $props()

  const limit = schema.properties.reactions.items.properties.left.maxItems
  let names = $derived(
    new Map(species.map(({ id, name }) => [id, name === id ? id : `${name} (${id})`])),
  )
  let molecules = $derived(ids?.map((id) => names.get(id) ?? id) ?? [])
  let full = $derived(molecules.length >= limit)
  let over = $state(false)

  function add(id: string) {
    if (!full && names.has(id)) change([...(ids ?? []), id])
  }
</script>

<fieldset
  class={['reaction-side', { over, 'mixed-value': ids === undefined }]}
  data-help={ids === undefined
    ? 'Values differ. Choose or drop an entity to set this side for all selected reactions.'
    : 'Choose an entity or drag its name here from the Entities panel. Add it again for another molecule.'}
  ondragover={(event) => {
    const transfer = event.dataTransfer
    if (!transfer?.types.includes(speciesDragType)) return
    event.preventDefault()
    transfer.dropEffect = full ? 'none' : 'copy'
    over = !full
  }}
  ondragleave={(event) => {
    if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget))
      over = false
  }}
  ondrop={(event) => {
    over = false
    const id = event.dataTransfer?.getData(speciesDragType)
    if (!id) return
    event.preventDefault()
    add(id)
  }}
>
  <legend>{label}</legend>
  {#if ids === undefined}
    <small aria-label="Values differ">-</small>
  {:else if ids.length}
    <ul class="reaction-species-list">
      {#each molecules as name, index}
        <li class="reaction-species">
          <span>{name}</span>
          <button
            type="button"
            aria-label={'Remove ' + name}
            data-help={ids.length <= minimum ? 'Keep at least one entity in the reaction.' : undefined}
            disabled={ids.length <= minimum}
            onclick={() => change(ids!.filter((_, position) => position !== index))}><X /></button
          >
        </li>
      {/each}
    </ul>
  {:else}
    <small>Environment</small>
  {/if}
  <select
    aria-label={'Add entity to ' + label.toLowerCase()}
    disabled={full}
    onchange={(event) => {
      const value = event.currentTarget.value
      if (value === '∅') change([])
      else add(value)
      event.currentTarget.value = ''
    }}
  >
    <option value="" disabled selected
      >{full ? `Limit of ${limit} molecules reached` : 'Choose or drop an entity…'}</option
    >
    {#if ids === undefined && minimum === 0}<option value="∅">Environment</option>{/if}
    {#each names as [id, name] (id)}
      <option value={id}>{name}</option>
    {/each}
  </select>
</fieldset>
