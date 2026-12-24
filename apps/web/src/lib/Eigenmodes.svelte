<script lang="ts">
  type Mode = {
    eigenvalue: [number, number]
    real: number[]
    imaginary: number[]
    residual: number
  }
  let { ids, modes }: { ids: string[]; modes: (Mode | null)[] } = $props()
  let selected = $state(0)
  const mode = $derived(modes[selected])
  const number = (n: number) => Number(n.toPrecision(5))
</script>

<details>
  <summary>Eigenmodes</summary>
  <label>
    Mode
    <select bind:value={selected}>
      {#each modes as item, index}
        <option value={index}>
          {index + 1} · {item ? item.eigenvalue.map(number).join(', ') : 'Unavailable'}
        </option>
      {/each}
    </select>
  </label>
  {#if mode}
    <p>Right eigenvector · residual {mode.residual.toExponential(3)} /s</p>
    <table aria-label="Eigenvector components">
      <thead
        ><tr><th scope="col">Species</th><th scope="col">Real</th><th scope="col">Imaginary</th></tr
        ></thead
      >
      <tbody>
        {#each ids as id, i}
          <tr
            ><th scope="row">{id}</th><td>{number(mode.real[i])}</td><td>{number(mode.imaginary[i])}</td
            ></tr
          >
        {/each}
      </tbody>
    </table>
  {:else}
    <p>The numerical check did not verify an independent vector for this eigenvalue.</p>
  {/if}
</details>
