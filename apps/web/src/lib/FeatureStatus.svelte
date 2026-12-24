<script lang="ts">
  import type { RunSpec } from '@core/contracts/types'
  import { estimate } from '@core/workbench'
  import { supportsSpatialGrid } from '@core/workbench/grid'
  import { escapeAnalysisLimitSeconds } from './escape-ensemble'
  import {
    exceedsLocalRunLimit,
    localAnalysisLimitSeconds,
    localRunLimits,
    supportsNativeAnalysis,
    type LabCapabilities,
  } from './provider'

  let { spec, lab, safe }: { spec: RunSpec; lab: LabCapabilities | null | undefined; safe: boolean } =
    $props()

  type Status = 'available' | 'limited' | 'unavailable' | 'checking'
  const studyNames = {
    steady: 'Steady states',
    cores: 'Autocatalytic cores',
    escape: 'Escape ensembles',
    path: 'NEP paths',
  }
  const z3Names = { discover: 'Discovery', pac: 'PAC', cac: 'CAC' }
  const localRunHelp = `Up to ${localRunLimits.samples.toLocaleString('en-US')} samples and ${localRunLimits.bytes / 1_000_000} MB of output per run.`
  const spatialHelp = 'A 2 × 2 grid needs a single-patch Euler model without feeds or fixed species.'
  const localOutputLimited = $derived(exceedsLocalRunLimit(estimate(spec)))
  const gridSupported = $derived(supportsSpatialGrid(spec))
  const labMethodSupported = $derived(lab?.methods.includes(spec.method))
  const labStudies = $derived(supportedNames(studyNames, lab?.studies))
  const labZ3 = $derived(supportedNames(z3Names, lab?.nativeSolvers))
  const labMsolve = $derived(lab?.nativeSolvers.includes('polynomial'))
  const msolveModelSupported = $derived(lab && supportsNativeAnalysis(spec, lab, 'polynomial'))

  function supportedNames(names: Record<string, string>, advertised: string[] | undefined) {
    return Object.entries(names)
      .filter(([id]) => advertised?.includes(id))
      .map(([, name]) => name)
  }
</script>

{#snippet chip(name: string, status: Status, label: string, detail?: string)}
  <li class="feature-chip" data-status={status} title={detail}>
    <span>{name}</span> <span aria-hidden="true">·</span> <span class="feature-status">{label}</span>
  </li>
{/snippet}

{#snippet capabilityChip(name: string, supported: string[], total: number)}
  {#if supported.length === total}
    {@render chip(name, 'available', 'Available', supported.join(', '))}
  {:else if supported.length}
    {@render chip(name, 'limited', `${supported.length} of ${total}`, supported.join(', '))}
  {:else}
    {@render chip(name, 'unavailable', 'Unavailable')}
  {/if}
{/snippet}

<ul class="feature-statuses" role="list" aria-label="Feature availability">
  {@render chip(
    'Local runs',
    localOutputLimited ? 'unavailable' : 'available',
    localOutputLimited ? 'Output limit exceeded' : 'Available',
    localRunHelp,
  )}
  {@render chip('Local analysis', 'limited', `${localAnalysisLimitSeconds} s limit · escape ${escapeAnalysisLimitSeconds} s`)}
  {@render chip(
    'Spatial grid',
    gridSupported ? 'limited' : 'unavailable',
    gridSupported ? '2 × 2 Euler' : 'Model unsupported',
    spatialHelp,
  )}
  {@render chip(
    'Extension packages',
    safe ? 'unavailable' : 'limited',
    safe ? 'Disabled in safe mode' : '1 package max',
  )}
  {#if lab === undefined}
    {@render chip('Lab', 'checking', 'Checking…')}
  {:else}
    {#if lab && labMethodSupported}
      {@render chip(
        'Lab runs',
        Number.isFinite(lab.retention) ? 'limited' : 'available',
        Number.isFinite(lab.retention) ? `${lab.retention} h retention` : 'Available',
      )}
    {:else}
      {@render chip('Lab runs', 'unavailable', lab ? 'Method unsupported' : 'Unavailable')}
    {/if}
    {@render capabilityChip('Lab studies', labStudies, Object.keys(studyNames).length)}
    {#if import.meta.env.VITE_LOCAL_Z3_MODULE && !lab}
      {@render chip('Local Z3', 'available', 'Core discovery, PAC and CAC')}
    {:else}
      {@render capabilityChip('Z3 jobs', labZ3, Object.keys(z3Names).length)}
    {/if}
    {#if labMsolve}
      {@render chip(
        'msolve jobs',
        msolveModelSupported ? 'limited' : 'unavailable',
        msolveModelSupported ? '1–8 dynamic species' : 'Model unsupported',
        'Polynomial steady-state search supports 1–8 dynamic species.',
      )}
    {:else}
      {@render chip('msolve jobs', 'unavailable', 'Unavailable')}
    {/if}
  {/if}
</ul>

<style>
  .feature-statuses {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 4px 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .feature-chip {
    display: inline-flex;
    align-items: baseline;
    gap: 4px;
    padding: 2px 7px;
    border: 1px solid var(--line);
    border-radius: 999px;
    background: var(--bg);
    color: var(--text);
    line-height: 1.3;
  }
  .feature-status {
    color: var(--muted);
  }
  [data-status='available'] .feature-status {
    color: #a4d5b9;
  }
  [data-status='limited'] .feature-status {
    color: #f5c69c;
  }
  [data-status='unavailable'] .feature-status {
    color: var(--danger);
  }
</style>
