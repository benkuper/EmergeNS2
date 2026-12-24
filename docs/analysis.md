# Analysis and evidence · preview 1

Scientific reviewer requested — Denis Kuperberg. No sign-off recorded.

## Core search

The reference is [Thermodynamic consistency of autocatalytic cycles](https://pmc.ncbi.nlm.nih.gov/articles/PMC12067211/) and [the authors’ definitions 1 and 4](https://perso.ens-lyon.fr/denis.kuperberg/papers/autocata.pdf). Each included reaction uses at least one internal species on either side. Require strictly positive S v in every internal row. Stoichiometry counts repeated IDs. Positive flux points from left to right. We restrict directions to nonzero rate constants and omit fixed species from internal sets.

The local preview tries up to 200,000 signed integer flow vectors with absolute values 1 through 4. It visits smaller supports first and excludes supersets of a found support. It retains up to 32 candidates with at most four species and four reactions each. Minimality is relative to that search. Neither a missing candidate nor minimality in this grid proves a real-valued claim. A kinetic witness requires positive concentrations, actual forward minus reverse flow, and minimum internal production greater than 1e-9 µM/s. The initial state and 127 deterministic trials are examined. Activity uses the minimum production at up to 256 sampled times. Missing activity means the run failed or exceeded its budget. Arbitrary user rates may lack a thermodynamic realization.

## Stability and studies

Steady states use an orthonormal basis for the span of reaction vectors and external fluxes after fixing chemostats. Damped Newton uses an analytical mass-action Jacobian in the dynamic subspace, eight starting guesses projected into the initial compatibility class, up to 60 iterations and original residual below 1e-9 µM/s. Candidates within 1e-6 µM are merged. The leading real part of the projected spectrum determines stability, with a marginal band ±1e-7 /s. Schur basis columns span invariant subspaces and need not be individual eigenvectors. Sensitive classifications and multiple roots need review. Repeated reactants contribute one product-rule term per occurrence, including at a zero concentration. The search cannot certify completeness.

First escape uses the first recorded observation satisfying the boundary, including time zero. Set `speciesId` and `direction` (`atMost` or `atLeast`). Defaults are the first species and `atMost`. The crossing time depends on sample spacing. Null denotes right censoring at the horizon. Disable equilibrium stopping. Each trial adds its zero-based global index to the seed. For parallel batches assign disjoint ranges using `startIndex` and `trials` (1–128 per request). Combining histogram counts is valid only for identical recipes, boundaries and binning. The `bins` equal-width intervals are left-closed with the horizon included in the final bin. Censored trials are counted separately.

Pass `--stream` after the request to receive one JSON line per trial with cumulative histogram and censor count. The last line contains the complete recipe and evidence. Treat an interrupted stream without that line as partial.

A path study can use a scalar `endpoint` for the one-variable reference or an array of endpoint concentrations in model order for an autonomous Euler model with up to eight dynamic species. Include the unchanged values of fixed species. The vector solver checks the original derivatives at both endpoints, the initial stoichiometric compatibility class and the projected spectrum. The start must be stable and the endpoint must have exactly one unstable direction. Both spectra must exclude marginal modes. Interior points stay in the same compatibility class. The solver minimizes the fixed-time squared drift defect with the original concentration-space Euclidean norm and uses an analytical projected gradient. A stalled line search or iteration limit returns the last candidate and its residual. See the [path references and review procedure](review/README.md#nep-reference).

## Native solver profile

Build with `docker build -t emergens-solvers services/solvers`. Pipe one request per process using `bash scripts/solver.sh < fixtures/polynomial-request.json`. The command runs offline. To use the same checked recipes with reconnect, ownership and retention in the private lab, enable the optional [queued solver profile](lab.md#queued-native-solver-jobs). It does not accept a path, raw solver expression or executable from the requester. The wrapper limits CPU time, memory, process count and file size and uses an ephemeral working directory, read-only filesystem and no network.

* **Z3 discovery** enumerates inclusion-minimal PACs in the signed integer domain. Run `bash scripts/solver.sh < fixtures/discover-request.json`. The two-step example needs three units of forward flux through r1 and two through r2 to grow both internal species. Set `bound` (1–100 per reaction), `maxSize` (2–16 internal species and reactions combined), and `limit` (1–32 reported witnesses). The solver exhausts smaller sizes before larger ones, blocks supersets, and rechecks every returned support and flux. A ten-second deadline or result cap can leave a partial list. Check `completeUnderBounds` before drawing conclusions even in this discrete domain.
* **Z3 verification** accepts kind pac, multi-pac or cac, spec, supports (each with species and reactions as ID arrays) and bound from 1 to 100. It checks supplied supports and shared witnesses. PAC bounds signed integer fluxes by absolute value. CAC bounds positive integer dynamic concentrations in µM and retains exact fixed levels. A returned witness is rechecked using fractions. Only explicit unsat proves infeasibility in that domain. Timeout, missing solver or inconclusive output yields unknown.
* **msolve** accepts kind polynomial and a spec with one to eight dynamic species, optional fixed species, no grid and no scheduled feeds. The adapter parses decimal text or JSON numbers exactly, substitutes fixed concentrations, selects independent production rows and restores conserved totals from the initial state by rational elimination. It clears denominators and sends the resulting square system to msolve. Each returned point follows the order in `variables`. The provider checks nonnegativity and recomputes every original derivative and conservation error at the reported double-precision coordinates with absolute tolerance 1e-9. A scalar result keeps its original scalar format. Positive-dimensional systems, unsupported interval formats and timeouts yield unknown. No active dynamics or an identically zero reduced equation is unsupported. Rejected or unrecognized intervals give no coverage guarantee. The browser uses f64 and cannot restore extra input digits. Supply original decimal strings to the operator provider to preserve them.

CLI examples from a POSIX shell:

```sh
cargo run -p cli -- '{"kind":"steady"}' < fixtures/decay.json
cargo run -p cli -- '{"kind":"cores"}' < fixtures/autocatalysis.json
cargo run -p cli -- '{"kind":"escape","level":1,"trials":10}' --stream < fixtures/decay.json
cargo run -p cli -- '{"kind":"path","endpoint":1,"intervals":128,"bend":-0.2}' < fixtures/path.json
cargo run -p cli -- '{"kind":"path","endpoint":[0.25,0.75],"intervals":64}' < fixtures/conserved-path.json
```
