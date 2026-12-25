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

  let {
    spec,
    lab,
    safe,
    pacOptimized,
  }: {
    spec: RunSpec
    lab: LabCapabilities | null | undefined
    safe: boolean
    pacOptimized: boolean
  } = $props()

  type Status = 'available' | 'limited' | 'unavailable' | 'checking'
  const model = $derived(spec.model)
  const hasSpecies = $derived(model.species.length > 0)
  const dynamicCount = $derived(model.species.filter((item) => !item.fixed).length)
  const hasDynamic = $derived(dynamicCount > 0)
  const autonomous = $derived(!model.exchanges?.length && !model.pulses.length)
  const numericalStudies = $derived(
    autonomous && model.species.length <= 32 && model.reactions.length <= 128,
  )
  const pathSupported = $derived(hasDynamic && numericalStudies && dynamicCount <= 8)
  const overOutput = $derived(exceedsLocalRunLimit(estimate(spec)))
  const labRun = $derived(lab?.methods.includes(spec.method))
  const gridSupported = $derived(hasSpecies && supportsSpatialGrid(spec))
  const labPac = $derived(lab && supportsNativeAnalysis(spec, lab, 'discover'))
  const polynomial = $derived(lab && supportsNativeAnalysis(spec, lab, 'polynomial'))
  const kineticGrid = $derived(
    autonomous &&
      (pacOptimized ||
        (lab?.nativeSolvers.includes('cac') &&
          model.species.length <= 64 &&
          model.reactions.length <= 128)),
  )
  const localRunHelp = `On-device runs support up to ${localRunLimits.samples.toLocaleString('en-US')} samples and ${localRunLimits.bytes / 1_000_000} MB of output. Increase steps per sample to reduce output.`
  const pacHelp =
    'Search for inclusion-minimal PACs without preset flux, core size, result, or time limits. You can stop the search and keep verified cores.'
</script>

{#snippet chip(name: string, status: Status, label: string, detail?: string)}
  <li class="feature-chip" data-status={status} title={detail}>
    <span>{name}</span> <span aria-hidden="true">·</span> <span class="feature-status">{label}</span>
  </li>
{/snippet}

<ul class="feature-statuses" role="list" aria-label="Feature availability">
  {@render chip(
    'Simulation',
    lab === undefined ? 'checking' : hasSpecies && (!overOutput || labRun) ? 'available' : 'unavailable',
    !hasSpecies
      ? 'Add species'
      : lab === undefined
        ? 'Checking…'
        : labRun
          ? 'Run on Lab'
          : overOutput
            ? 'Reduce recorded samples'
            : 'On this device',
    localRunHelp,
  )}
  {@render chip(
    'Background runs',
    lab === undefined ? 'checking' : labRun && hasSpecies ? 'available' : 'unavailable',
    lab === undefined
      ? 'Checking…'
      : !lab
        ? 'Connect a Lab'
        : !hasSpecies
          ? 'Add species'
          : !labRun
            ? 'Method unsupported'
            : Number.isFinite(lab.retention)
              ? `${lab.retention} h retention`
              : 'Available',
    'Submitted Lab runs can continue after you close the workbench.',
  )}
  {@render chip(
    'Spatial grid',
    gridSupported ? 'limited' : 'unavailable',
    gridSupported ? '2 × 2 Euler' : 'Model unsupported',
    'A 2 × 2 grid needs a single-patch Euler model without feeds or fixed species.',
  )}
  {@render chip(
    'PAC',
    hasDynamic ? 'available' : 'unavailable',
    !hasDynamic
      ? 'Add dynamic species'
      : pacOptimized
        ? 'Z3 optimized'
        : labPac
          ? 'Exact · Z3 in Studies'
          : 'Exact search',
    pacHelp,
  )}
  {@render chip(
    'CAC',
    !hasDynamic || !autonomous ? 'unavailable' : kineticGrid ? 'available' : 'limited',
    !hasDynamic
      ? 'Add dynamic species'
      : !autonomous
        ? 'Autonomous model required'
        : kineticGrid
          ? 'Grid verification'
          : 'Numerical search',
    'Check whether concentrations can drive positive production in a core. Grid verification checks the selected concentration grid.',
  )}
  {@render chip(
    'Steady states',
    !hasDynamic || !(polynomial || numericalStudies)
      ? 'unavailable'
      : polynomial
        ? 'available'
        : 'limited',
    !hasDynamic
      ? 'Add dynamic species'
      : polynomial
        ? 'Polynomial search'
        : numericalStudies
          ? 'Numerical search'
          : 'Model unsupported',
    `Includes stability analysis. On-device numerical analysis runs for up to ${localAnalysisLimitSeconds} s.`,
  )}
  {@render chip(
    'Escape ensembles',
    hasDynamic && numericalStudies ? 'limited' : 'unavailable',
    hasDynamic && numericalStudies ? 'On this device' : 'Model unsupported',
    `Escape ensembles run for up to ${escapeAnalysisLimitSeconds} s on this device.`,
  )}
  {@render chip(
    'NEP paths',
    pathSupported ? 'limited' : 'unavailable',
    pathSupported ? 'On this device' : 'Model unsupported',
    `Paths support up to eight dynamic species and run for up to ${localAnalysisLimitSeconds} s on this device.`,
  )}
  {@render chip(
    'Extension packages',
    safe ? 'unavailable' : 'limited',
    safe ? 'Disabled in safe mode' : '1 package max',
  )}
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
