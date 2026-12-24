# Delivery status

Each backlog item counts once. Partial work stays open until its acceptance check passes. Percentages are rounded.

| Milestone | Progress | Done | Checks passed |
|---|---|---:|---:|
| M0 · Foundations | ████████░░ | 80% | 4 / 5 |
| M1 · Working demo | ██████████ | 100% | 6 / 6 |
| M2 · Static preview | ██████████ | 100% | 8 / 8 |
| M3 · Research tools | ██████████ | 100% | 6 / 6 |
| M4 · Lab deployment | ██████████ | 100% | 6 / 6 |
| M5 · Scientific parity | ███████░░░ | 67% | 6 / 9 |
| **Overall** | █████████░ | 90% | 36 / 40 |

**Review needed** · Denis Kuperberg is the requested scientific reviewer. See the [review packet](docs/review/README.md) for the reference run and outstanding decisions.

[Preview downloads](https://github.com/benkuper/EmergeNS2/releases) · [Capability matrix](docs/support.md) · [Acceptance criteria](Backlog.csv) · [CI checks](https://github.com/benkuper/EmergeNS2/actions)

<details><summary>All 40 acceptance checks</summary>

| Item | State | Evidence or next check |
|---|---|---|
| EN-01 | Open | Draft assigned to Denis Kuperberg. [Scientific sign-off](docs/review/README.md) outstanding. |
| EN-02 | Passed | Static root and subdirectory tests passed. The [GitHub Pages workbench](https://benkuper.github.io/EmergeNS2/workbench/) ran a local simulation without API traffic. |
| EN-03 | Passed | Shared Rust and Vitest fixtures, finite-number checks and generated validators. [Wire compatibility](docs/support.md#wire-compatibility) tested against v0.5.0-preview. |
| EN-04 | Passed | QuickJS memory, interrupt and ambient access tests in tests/core.test.ts. Supervisor terminates disposable worker. |
| EN-05 | Passed | Wasm and native traces matched. Euler refinement and analytical tolerance passed. |
| EN-06 | Passed | Journal tests reject partial, unauthorized and stale proposals and preserve undo. |
| EN-07 | Passed | Disposable Wasm worker. Cancellation and rerun tested in e2e/replay.spec.ts. |
| EN-08 | Passed | Playwright edits rate, saves JSON, reloads and compares recorded values. |
| EN-09 | Passed | Script preview, apply and undo plus persisted schema-based threshold tested in browser. |
| EN-10 | Passed | Five public design-kit contributions with sandboxed handlers. Fixture checks and browser monitor passed. |
| EN-11 | Passed | Axum /api/v1/jobs accepts authorized RunSpec. PostgreSQL integration test compares native values and denies invalid tokens. |
| EN-12 | Passed | Keyboard edits, graph, multiplicity and undo in e2e/graph.spec.ts. |
| EN-13 | Passed | Rust kinetics tests cover mass balance, repeated IDs, chemostats and flows. Arrhenius converter tested. |
| EN-14 | Passed | Seeded chain and composition generators. Vitest checks reproducible digests and composition rules. |
| EN-15 | Passed | IndexedDB draft, OPFS storage where available and checked f64 archives. Browser tests cover large draft recovery, absent packages, [quota and failed write recovery](apps/web/check-storage.mjs). |
| EN-16 | Passed | Selected CSV columns are chunked with units and trace revision. Portable fixture compares exact values. |
| EN-17 | Passed | SDK pack and inspect, grant review, disable, offline installation and safe mode tested. |
| EN-18 | Passed | Feed expression compiler and standard pulse equivalence tested. Unknown physics refused. |
| EN-19 | Passed | Root and nested ZIPs and the offline package workflow passed. [Published startup measurements](docs/support.md#published-workbench-startup) check the same-origin static workflow. |
| EN-20 | Passed | Seeded noise passed 2048-seed mean and variance bands. See docs/dynamics.md. |
| EN-21 | Passed | SSA ensembles, repeated reactants and pending-event restart tested. [Sparse SSA benchmark](docs/support.md#event-dependency-benchmark) preserves outputs and measures caching. |
| EN-22 | Passed | Initial-condition series, phase canvas and aligned endpoint table tested in Chromium. |
| EN-23 | Passed | Rust unequal-volume mass balance and instability tests passed. |
| EN-24 | Passed | Patch replay frame checked against selected CSV data. |
| EN-25 | Passed | Rust block mean, rejected unbounded memory and worker timeout checked in Vitest and Playwright. |
| EN-26 | Passed | Static fallback and authorized remote run tested. PostgreSQL HTTP tests deny foreign identities. |
| EN-27 | Passed | PostgreSQL test covers quota, cancellation, expired lease reclaim and stale publication rejection. |
| EN-28 | Passed | SSE, owner checks, immutable f64 artifacts and expiry sweep tested on PostgreSQL. |
| EN-29 | Passed | Browser test checks explicit approval, single submission, reconnect and deletion. |
| EN-30 | Passed | Digest rejection and fuel-limited mean checked. [CI](https://github.com/benkuper/EmergeNS2/actions/runs/51620424480) ran Z3 and msolve in a network-disabled, read-only container. |
| EN-31 | Passed | Clean Compose installation, live lab workflow and nested static tests passed in [GitHub Actions](https://github.com/benkuper/EmergeNS2/actions/runs/51618943513). |
| EN-32 | Passed | Small bounded support search with strict subset pruning. Feasible and infeasible toy cases in science.rs. |
| EN-33 | Passed | Kinetic margins, sample activity, inconclusive outcomes and exportable linked evidence tested. |
| EN-34 | Passed | Z3 tests cover minimal PAC enumeration, signed fluxes, multi-PAC, exact rational-grid CAC, partial results and timeouts. Optional lab jobs use a network-disabled worker. [Example](fixtures/discover-request.json). |
| EN-35 | Passed | Analytical Jacobian and verified right eigenmodes tested on complex, repeated and defective spectra, conserved modes and marginal stability. |
| EN-36 | Passed | Real msolve tests cover coupled quadratic systems, fixed species, conservation, rejected roots and residuals. Queued lab jobs preserve explicit decimal strings. [Limits](docs/analysis.md). |
| EN-37 | Passed | [Escape study](docs/analysis.md) streams cumulative histograms. [Durable lab studies](docs/lab.md#durable-research-studies) replay counts and use the same indexed seeds as native shards. |
| EN-38 | Open | Rust and Python agree on scalar and conserved two-species paths across three resolutions and three starting paths each. CI saves the comparisons. [Independent reviewer reproduction](docs/review/README.md) pending. |
| EN-39 | Open | [Provider checks](docs/lab.md#provider-comparison), [failed publication](docs/lab.md#failure-and-recovery-drill), browser quota tests and checked research downloads. Awaiting [physical device evidence](docs/review/README.md#low-memory-device-review) and review. |
| EN-40 | Open | [SDK walkthrough](docs/extensions.md) tested with a custom CSV package in QuickJS. New contributor checks on both deployments and v1 approval remain open. |

</details>
