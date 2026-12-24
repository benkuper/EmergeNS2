# Capability and release matrix

The static site and optional lab use the same Rust engine. All functionality is preview quality. The tracker measures the backlog’s acceptance checks, not research approval or feature completeness.

| Workflow | Available | Evidence | Remaining limits |
|---|---|---|---|
| Model design | Editable IDs in reaction sides, linked graph, sources, sinks, fixed levels and barrier conversion | graph.spec.ts, kinetics.rs | One canonical unit system. Arrhenius conversion in both directions. No Gibbs-mode editor. |
| Generation | Seeded chains and two-block composition networks with inclusion rules | portable.test.ts, composition.test.ts | Two building blocks and at most 12 levels. |
| Dynamics | Euler, multiplicative noise and direct SSA, saved pause | core.test.ts, studies.rs | Equilibrium stopping available for autonomous Euler. No coupled events. |
| Comparison | Initial-condition table, phase portrait, endpoint table and CSV | studies.spec.ts, portable.test.ts | 12 retained results, 100 sample rows displayed. No interpolation. |
| Space | Deterministic two-by-two exchange and replay | studies.rs, studies.spec.ts | Dynamic species only. No spatial SSA. |
| Autocatalysis | Bounded local candidates and kinetic witnesses, operator Z3 for supplied supports | science.rs, test_provider.py | Integer bounds, no real-valued completeness. |
| Steady states | Projected Newton and Schur stability, operator msolve | science.rs, research.test.ts, test_provider.py | Polynomial adapter handles one dynamic variable. |
| Advanced studies | Censored escape trials and fixed-time 1D path | science.rs, review/reference.json | Independent reproduction pending. |
| Extensibility | Selection scripts, TSV, observer, feed expressions, isolated statistics | demo.spec.ts, offline.spec.ts, abi.test.ts | Single installed package, restricted form and output types. No marketplace or public trust review. |
| Automation | Shared CLI, Wasm, PostgreSQL jobs, polling and SSE | core.test.ts, research.test.ts, lab.spec.ts, services/api/src/tests.rs | Approved operators run native solvers separately. No public hosting. |

## Before v1

Record the scientific decisions and independent reproduction in [the review packet](review/README.md). Extend the evidence with a physical low-memory device, browser and native timing envelopes, storage exhaustion, and a lab operator’s retention and recovery review. Validate the author workflow with a new contributor. Review distribution licenses, package sandbox and solver isolation. Do not infer proof of absence from an empty search.
