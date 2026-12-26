# Capability and release matrix

The static site and optional lab use the same Rust engine. All functionality is preview quality. The tracker measures the backlog’s acceptance checks, not research approval or feature completeness.

| Workflow | Available | Evidence | Remaining limits |
|---|---|---|---|
| Model design | Editable IDs in reaction sides, linked graph, sources, sinks, fixed levels and barrier conversion | graph.spec.ts, kinetics.rs | One canonical unit system. Arrhenius conversion in both directions. No Gibbs-mode editor. |
| Generation | Seeded chains and two-block composition networks with inclusion rules | portable.test.ts, composition.test.ts | Two building blocks and at most 12 levels. |
| Dynamics | Euler, multiplicative noise and direct SSA, saved pause | core.test.ts, studies.rs | Equilibrium stopping available for autonomous Euler. No coupled events. |
| Comparison | Initial-condition table, phase portrait, endpoint table and CSV | studies.spec.ts, portable.test.ts | 12 retained results, 100 sample rows displayed. No interpolation. |
| Space | Deterministic two-by-two exchange and replay | studies.rs, studies.spec.ts | Dynamic species only. No spatial SSA. |
| Autocatalysis | Exact PAC discovery, numerical kinetic checks, and Z3 shared witness and concentration-grid verification | science.rs, test_provider.py | PAC enumeration can be expensive. CAC grid infeasibility applies to the selected grid. |
| Steady states | Projected Newton, Schur stability and residual-checked right eigenvectors, operator msolve | science.rs, research.test.ts, test_provider.py | Polynomial adapter supports models with up to 64 total species and handles conserved totals. |
| Advanced studies | Censored escape trials and fixed-time scalar and coupled paths with durable lab jobs | science.rs, coupled_path.rs, review/reference.json | NEP paths use the shared budget of 32 species and 128 reactions. Independent reproduction pending. |
| Extensibility | Selection scripts, TSV, observer, feed expressions, isolated statistics | demo.spec.ts, offline.spec.ts, abi.test.ts, sdk.test.ts | Single installed package, restricted form and output types. No marketplace or public trust review. |
| Automation | Shared CLI, Wasm, PostgreSQL jobs, polling and SSE | core.test.ts, research.test.ts, lab.spec.ts, check-providers.mjs, services/api/src/tests.rs | Run native solvers offline or enable the network-disabled lab worker. No public hosting. |

## Wire compatibility

The version 1 [run](../packages/contracts/run.schema.json), [model](../packages/contracts/model.schema.json), [result](../packages/contracts/result.schema.json) and [extension](../packages/contracts/manifest.schema.json) schemas are generated with `pnpm generate`. Run `node scripts/check-compatibility.mjs` with the `v0.5.0-preview` Git tag available. The check compares the generated schema subset with the published preview. It allows optional additions to closed objects, enum expansion and relaxed required lists. It flags removed fields, narrowed enums, new requirements and other changed constraints for review. It checks the current reader against old documents. Older installations can still reject new fields, and numerical validity requires separate engine checks.

## Measurement notes

After `pnpm wasm` and installing Playwright's three browsers, run `node scripts/benchmark.mjs` to refresh [benchmark.json](review/benchmark.json). The harness compares Rust release and browser Wasm with the same digest, event count and endpoint checks. Each case records the first timed integration followed by 20 repetitions. The timer excludes engine loading, model compilation, result serialization and plotting. The byte estimate covers dense f64 sample columns. Peak process memory and startup need separate measurement.

On the recorded Windows host, the 100-species chain median was 4.435 ms native, 6 ms in Chromium, 52 ms in Firefox and 10 ms in WebKit. Firefox exceeded the proposed 2× investigation threshold across all six cases. Several WebKit cases also exceeded it. These headless measurements warrant profiling before automatic provider selection. They do not predict performance on other devices.

The [lab drill](lab.md#failure-and-recovery-drill) checks a failed PostgreSQL write during batch publication. It checks recovery, checksum, cursor replay and retention. Run `node apps/web/check-storage.mjs` after installing Chromium to exercise a real origin quota override and an injected IndexedDB commit failure. Both checks verify the previous draft and its chunks survive, the failed save leaves no extra chunks, and a retry succeeds once capacity is available. These checks use a disposable browser profile. The CI lab exercises an isolated, full 1 MiB output filesystem. It leaves the main database volume available.

### Euler sweep benchmark

Run `node scripts/benchmark-sweep.mjs` after installing Playwright Chromium. The script starts a local Vite server and compares a single reusable Wasm worker, a pool of up to four Wasm workers, and WebGPU on a 10-species chain with 10,000 Euler steps. Timings cover worker startup or reuse, integration, result transfer and construction of the endpoint plot. The benchmark checks concentrations against f64, verifies conservation, and checks a second model with repeated reactants, a fixed species, a source and sink, and a partial final step. Use `--software` to check the shader through SwiftShader. Use hardware for performance measurements.

In Chromium 149 on the Windows reference laptop with Intel Xe LPG graphics, warm median times to a plotted result were:

| Trials | Wasm serial | Wasm pool | WebGPU |
|---:|---:|---:|---:|
| 1 | 3.3 ms | 1.8 ms | 100.2 ms |
| 32 | 24.7 ms | 10.2 ms | 101.3 ms |
| 256 | 234.3 ms | 72.1 ms | 99.8 ms |
| 1,024 | 786.2 ms | 316.0 ms | 100.4 ms |

Across seven warm runs per case, the largest endpoint difference from f64 was 0.000017 µM. The first 1,024-trial WebGPU run took 160.6 ms. These timings describe one workload and GPU.

### Published workbench startup

Run `node scripts/measure-startup.mjs https://deniskup.github.io/EmergeNS2/ startup.json` after installing Chromium. The script starts ten fresh contexts with a 20 Mbps link and 50 ms added latency. It measures from navigation to an editable starting concentration and actionable Run control. HTTP cache and service workers are disabled. The measurement does not control upstream caches or system DNS.

The [published measurements](review/startup.json) use Chromium on the Windows reference laptop. The latest run measured a median of 508 ms and p95 of 662 ms. An earlier set measured 510 ms median and 3,503 ms p95, above the 3 s startup target. With ten trials the nearest-rank p95 is the slowest sample. Neither set saw API or third-party requests. These measurements cover the reference laptop. The physical low-memory device check remains open.

### Event dependency benchmark

The event simulator caches propensities for channels whose reactants stay unchanged. It recomputes affected channels and sums the cumulative hazards in the original order before a draw. Run `node scripts/benchmark-ssa.mjs PATH_TO_V0_7_CHECKOUT` to compare with the prior preview. The check uses 400 species, 400 directed channels and 6,403 events. On the recorded Windows reference machine, the median integration time fell from 3.04 ms to 1.55 ms across 20 measured runs. The p95 was 3.08 ms before and 2.35 ms after. The reported input digest, final state and event counts matched. A separate checkpoint test compares all 80 channel IDs, jump times and samples against a v0.7.0-preview reference that includes repeated reactants, a chemostat and external flows.

## Before v1

Record the scientific decisions and independent reproduction in [the review packet](review/README.md). See [timing evidence](review/benchmark.json). Extend the evidence with a [physical low-memory device run](review/README.md#low-memory-device-review) and a lab operator’s retention and recovery review. Validate the author workflow with a new contributor. Review distribution licenses, package sandbox and solver isolation. Do not infer proof of absence from an empty search.
