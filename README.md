# EmergeNS 2

A local-first reaction network workbench with a Rust simulation engine.

[Delivery status](STATUS.md) · [Plan](EmergeNS-Implementation-Plan.md) · [Acceptance checks](Backlog.csv) · [Scientific conventions](docs/science.md) · [Design kit](design-kit/README.md)

Development preview. Scientific conventions and release evidence require review.

[Capability matrix](docs/support.md) · [Using extensions](docs/extensions.md) · [Simulation methods](docs/dynamics.md) · [Lab deployment](docs/lab.md) · [Analysis](docs/analysis.md) · [Review packet](docs/review/README.md)

## Browser and server modes

Both modes use the same workbench. **This device** runs locally by default, including on GitHub Pages and in a lab deployment. A configured private lab also offers **Lab server** as a run location. The comparison describes the intended behavior. See [delivery status](STATUS.md) for what has passed validation so far.

|                      | Browser mode · This device                                                                                                                                                                                      | Server mode · Lab server                                                                                                                                                                                                                                      |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workload size        | Run routine Euler, noise, and Gillespie simulations, deterministic diffusion on small grids, and small batches of runs. Device memory, output limits, and browser storage quotas constrain job size.            | Native workers can handle larger batches, grids, and studies for supported methods. The lab enforces job, runtime, and output limits.                                                                                                                         |
| Closing the tab      | The browser can suspend or stop a run when you leave. Supported runs can resume from their last compatible saved checkpoint.                                                                                    | Submitted jobs can continue while you disconnect. Reconnect with the same lab identity to check progress and retrieve results within the retention window.                                                                                                    |
| Research and solvers | Core and steady-state searches are bounded or numerical. An empty result can be inconclusive. Small escape ensembles and non-equilibrium potential (NEP) path studies run locally within their compute budgets. | Supported studies can run as durable jobs. An optional solver profile adds Z3 for bounded autocatalytic core searches and msolve for supported polynomial steady-state systems. Any completeness claim applies only to the solver's stated domain and bounds. |
| Data and access      | Local runs require no account and keep model inputs on your device. Cached app assets support offline use. Browser storage can be evicted, so export projects and results you want to keep.                     | Submission requires a lab token and your approval to send the required model and run inputs. Jobs and artifacts are private to the submitting identity and expire under the lab's retention policy.                                                           |
| Extensions           | Installed scripts and packages run locally within sandbox and resource limits.                                                                                                                                  | The workbench still runs local extensions on your device. Server computation uses providers approved by the lab operator.                                                                                                                                     |

Spatial support is limited to deterministic diffusion in both modes. For supported model and solver combinations, see [simulation methods](docs/dynamics.md) and [analysis](docs/analysis.md). For setup and job limits, see [lab deployment](docs/lab.md).

## Build and run

Use Node 22.14+, pnpm 10.34.10, Rust 1.95 via rustup, and a native linker.

Run the web app from the repository root.

- `pnpm dev` runs simulations in the browser with Wasm.
- `pnpm dev --server` starts local PostgreSQL, the Rust Lab API, the job runner, and Vite. Choose **Lab server** under **Run location** and use the token printed in the terminal. See [local lab setup](docs/lab.md#local-development).

Both commands install workspace dependencies, prepare the Rust Wasm target and bindings tool if needed, and start Vite. Open the URL it prints. Vite applies frontend edits as you save. Add `--watch` to either command to rebuild Wasm and reload the browser when its Rust sources or build inputs change.

To produce the static build separately, run these commands.

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.114 --locked
pnpm install --frozen-lockfile
pnpm build
```

Serve `apps/web/build` as static files with directory indexes and the Wasm MIME type. For subdirectories set BASE_PATH to e.g. `/lab` during build and preview. Run the CLI with `cargo run -p cli < fixtures/decay.json` in a POSIX shell. On Windows pipe the UTF-8 bytes with Node or use cmd input redirection.

## Open a legacy model

In the Workbench, use **Open** to load a nonspatial EmergeNS 1.x `.ens` file or legacy project JSON. Click **Run** to rerun the model from its saved starting conditions. **Save JSON** and **Archive** produce EmergeNS2 files.

The import uses the saved reaction network, rates, and run settings when available. It keeps the legacy starting molecule counts for Gillespie runs. EmergeNS2 generates a new stochastic trajectory using its own solver and random generator. If the file supplies no fixed seed, EmergeNS2 uses seed `42`. Desktop layout, past results, and analysis settings are omitted.

## Build preview downloads

From a clean checkout after installing dependencies, run `pnpm package:preview` and `node scripts/check-preview.mjs` with Playwright Chromium installed. The packer rebuilds Wasm, creates static ZIPs for the domain root and `/EmergeNS2/`, collects dependency notices, packs the example extension and review materials, and writes SHA-256 checksums in `target/preview`. It finishes with a root build for Compose. The smoke test opens each ZIP in an isolated browser, runs the example and checks for unexpected network requests. Publishing remains a separate release decision.

## GitHub Pages

The Pages workflow publishes the browser workbench from `main` at [benkuper.github.io/EmergeNS2](https://benkuper.github.io/EmergeNS2/). Lab services require a separate deployment. See [lab instructions](docs/lab.md).

## Validation

After building, run `cargo test --workspace`, `pnpm check`, `pnpm test`, `pnpm exec playwright install chromium` and `pnpm e2e`. To repeat browser coverage locally, install the WebKit and Firefox browsers with Playwright and run `pnpm exec playwright test --browser=all --workers=3`. The lab test uses an explicit LAB_TEST_TOKEN and a live lab. See [lab instructions](docs/lab.md). Regenerate wire contracts with `pnpm generate` and the progress table with `pnpm status`.
