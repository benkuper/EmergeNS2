# Delivery status

Each backlog item counts once. Partial work stays open until its acceptance check passes. Percentages are rounded.

| Milestone | Progress | Done | Checks passed |
|---|---|---:|---:|
| M0 · Foundations | ████████░░ | 80% | 4 / 5 |
| M1 · Working demo | ██████████ | 100% | 6 / 6 |
| M2 · Static preview | ░░░░░░░░░░ | 0% | 0 / 8 |
| M3 · Research tools | ░░░░░░░░░░ | 0% | 0 / 6 |
| M4 · Lab deployment | ░░░░░░░░░░ | 0% | 0 / 6 |
| M5 · Scientific parity | ░░░░░░░░░░ | 0% | 0 / 9 |
| **Overall** | ███░░░░░░░ | 25% | 10 / 40 |

See [Backlog.csv](Backlog.csv) for the full acceptance criteria.

| Item | State | Evidence or next check |
|---|---|---|
| EN-01 | Open | Draft in docs/science.md. Domain maintainer review outstanding. |
| EN-02 | Passed | Playwright static shell passed at / and /lab without an API. |
| EN-03 | Passed | Shared valid and invalid fixtures in Rust and Vitest. Generated JSON Schema, TS and Ajv. |
| EN-04 | Passed | QuickJS memory, interrupt and ambient access tests in tests/core.test.ts. Supervisor terminates disposable worker. |
| EN-05 | Passed | Wasm and native traces matched. Euler refinement and analytical tolerance passed. |
| EN-06 | Passed | Journal tests reject partial, unauthorized and stale proposals and preserve undo. |
| EN-07 | Passed | Disposable Wasm worker. Cancellation and rerun tested in e2e/replay.spec.ts. |
| EN-08 | Passed | Playwright edits rate, saves JSON, reloads and compares recorded values. |
| EN-09 | Passed | Script preview, apply and undo plus persisted schema-based threshold tested in browser. |
| EN-10 | Passed | Five public design-kit contributions with sandboxed handlers. Fixture checks and browser monitor passed. |
| EN-11 | Passed | Axum /api/v1/trial accepts authorized RunSpec. Rust HTTP service test compares native values and denies invalid token. |
| EN-12 | Planned | — |
| EN-13 | Planned | — |
| EN-14 | Planned | — |
| EN-15 | Planned | — |
| EN-16 | Planned | — |
| EN-17 | Planned | — |
| EN-18 | Planned | — |
| EN-19 | Planned | — |
| EN-20 | Planned | — |
| EN-21 | Planned | — |
| EN-22 | Planned | — |
| EN-23 | Planned | — |
| EN-24 | Planned | — |
| EN-25 | Planned | — |
| EN-26 | Planned | — |
| EN-27 | Planned | — |
| EN-28 | Planned | — |
| EN-29 | Planned | — |
| EN-30 | Planned | — |
| EN-31 | Planned | — |
| EN-32 | Planned | — |
| EN-33 | Planned | — |
| EN-34 | Planned | — |
| EN-35 | Planned | — |
| EN-36 | Planned | — |
| EN-37 | Planned | — |
| EN-38 | Planned | — |
| EN-39 | Planned | — |
| EN-40 | Planned | — |
