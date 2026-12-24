# Scientific review packet

Requested reviewer — Denis Kuperberg. The domain review has not yet been recorded. Independent NEP reproduction must identify the reviewer and their independence from implementation. This packet contains author-generated regression evidence only.

## Definitions

Review [conventions](../science.md), [dynamics](../dynamics.md) and [analysis](../analysis.md) against the scientific questions in the [plan](../../EmergeNS-Implementation-Plan.md). In particular confirm thresholds, mass-action scale factors, boundaries, generator assumptions, interpretation of bounded minimality and the path objective.

## NEP reference

The reference uses one concentration x with drift f(x) = x² − x, obtained from A → ∅ and 2A → 3A with both forward rates one in canonical units. The stable start is x=0 and the unstable endpoint is x=1. Time is 2 s. Set N=32 and h=2/N. Start with xᵢ=i/N. Fix both endpoints, keep all points nonnegative, and minimize

    S = (h / 2) Σᵢ ((xᵢ₊₁ − xᵢ)/h − f(xᵢ))²

This fixed-duration additive unit-noise action is a candidate path functional. It does not establish a global quasipotential. For an interior point use the preceding velocity residual minus (1+h f′(xᵢ)) times the current velocity residual. The original 32-interval straight start uses negative gradient directions with step length initially one, halved until strict improvement. Stop below gradient norm 1e-6 or after 4000 iterations. Check the recorded history and inspect convergence under refinement independently.

Run from the root of a clean checkout in a POSIX shell.

```sh
cargo test -p analysis
cargo run -q -p cli -- '{"kind":"path","endpoint":1}' < fixtures/path.json > reproduced.json
```

Set `intervals` to 32, 64 or 128 and `bend` to 0, −0.2 or 0.2 to repeat the refinement matrix. At normalized time t the initial fraction is t + bend × sin(πt). For finer grids and bent paths the search applies the inverse fixed-endpoint negative second difference scaled by h to the gradient before line search. The convergence check always uses the unscaled gradient at the returned point. A stalled line search and an iteration limit have separate termination codes.

Compare against [reference.json](reference.json). Independently implement or use another optimizer for the stated objective. Compare action to 1e-6 absolute and points to 1e-4, report gradient norm, examine 64 and 128 intervals, and document alternative initial paths and any discrepancies. These are proposed review tolerances.

## Additional numerical check

Run `python3 scripts/reproduce-path.py` from the root. This second implementation uses a tridiagonal Newton step and three initial shapes at 32, 64 and 128 intervals. For 32 intervals the straight start gives action 0.449277476974 and maximum absolute point difference 0.000001812 against the Rust result. [Numerical comparisons](refinement.json) are regression data. To compare both implementations at all nine cases, run `cargo build --locked -p cli` followed by `python3 scripts/reproduce-path.py --native-cli target/debug/cli > path-comparison.json`. On Windows use `target/debug/cli.exe`. The report includes both sets of points, independently recomputed action and gradient, fixture and executable digests, and runtime information. Independent review still needs a named reviewer to reproduce and evaluate the results.

## Conserved two-species path

The fixture starts at (A, B) = (0, 1) and ends at (0.25, 0.75). It conserves A + B = 1. Substituting B = 1 − A gives the independent scalar drift f(A) = (16/3)A²(1 − A) − A. The full action is twice the scalar action because each defect in B is the opposite of the defect in A. The projected residual in orthonormal coordinates is √2 times the scalar gradient norm. The native solver works with the original two-variable model. The Python check uses the scalar reduction to recompute the action and gradient, and compares paths across all nine combinations of mesh and initial shape.

```sh
cargo build --locked -p cli
python3 scripts/reproduce-path.py --conserved --native-cli target/debug/cli > conserved-path-comparison.json
```

Record whether the endpoint and conservation checks match the intended scientific behavior. One of the tests also embeds the scalar path in a two-dimensional system with a stable independent coordinate and checks that coordinate stays constant.

## Sign-off record

| Review | Requested reviewer | Evidence required | Decision |
|---|---|---|---|
| Domain definitions | Denis Kuperberg | Reviewed commit, date, accepted definitions and exceptions | Pending |
| Independent path reproduction | Denis Kuperberg, subject to independence confirmation | Implementation, environment, paths, actions, residuals and tolerances | Pending |

## Low-memory device review

Extract `review.zip` from the preview release. Open `device-review.html` in the browser on the physical test device. No compiler, server or internet connection is needed. Enter the device model and installed memory if known. Close unrelated tabs, keep the page foregrounded and choose **Run tests**. Save the JSON report and record whether the device stayed responsive. If the run stops, keep the partial report. Include the release tag and browser version with the review. The file sends no data anywhere. Chromium and Firefox were tested with Playwright offline mode. WebKit passed with HTTP requests blocked. Playwright’s WebKit offline emulation also blocked local file or worker loading on the Windows test host. If local workers are disabled, try a browser that permits them.

The report includes the Wasm digest, input digests, event counts, sample sizes, timing summaries, allocated Wasm memory after each case and maximum endpoint error against native reference results. A match requires the same digest, event count, sample dimensions and endpoint differences below 1e-8. Browser-reported device memory is approximate. Neither that value nor the Wasm allocation measures process peak memory. A successful desktop test of the file does not establish a low-memory result.

## Lab operator review

Run the [failure and recovery drill](../lab.md#failure-and-recovery-drill) and [provider comparison](../lab.md#provider-comparison) on a disposable installation. Then run one authorized job through the recorded recovery sequence. Resume from its event cursor, verify the result checksum and confirm deletion or expiry. Record the deployment tag, database version, recovery time, observed retention behavior and approval or exceptions.

| Operator | Commit and environment | Recovery observations | Retention and deletion | Decision |
|---|---|---|---|---|
| Pending | — | — | — | — |

## Contributor review

Use the [file format walkthrough](../extensions.md#build-a-file-format) from a clean checkout. A new contributor should record their experience independently of the implementation team.

| Contributor | Commit and package digest | Browser and deployment | Expected and observed result | Problems or decision |
|---|---|---|---|---|
| Pending | — | Static | — | — |
| Pending | — | Private lab | — | — |

Retain preview labeling until both reviews and the release matrix are resolved.
