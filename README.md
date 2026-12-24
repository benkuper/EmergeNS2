# EmergeNS 2

A local-first reaction network workbench with a Rust simulation engine.

[Delivery status](STATUS.md) · [Plan](EmergeNS-Implementation-Plan.md) · [Acceptance checks](Backlog.csv) · [Scientific conventions](docs/science.md) · [Design kit](design-kit/README.md)

Development preview. Scientific conventions and release evidence require review.

[Capability matrix](docs/support.md) · [Using extensions](docs/extensions.md) · [Simulation methods](docs/dynamics.md) · [Lab deployment](docs/lab.md) · [Analysis](docs/analysis.md) · [Review packet](docs/review/README.md)

## Build and run

Use Node 22.14+, pnpm 10.34.10, Rust 1.95 via rustup, and a native linker.

Run the web app locally from the repository root, including on a fresh checkout.

```sh
pnpm dev --watch
```

The command installs workspace dependencies, prepares the Rust Wasm target and bindings tool if needed, and starts Vite. Open the URL it prints. Vite applies frontend edits as you save. `--watch` also rebuilds Wasm when its Rust sources or build inputs change and reloads the browser after a successful build. Use `pnpm dev` for a single Wasm build at startup.

To produce the static build separately, run these commands.

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.114 --locked
pnpm install --frozen-lockfile
pnpm build
```

Serve `apps/web/build` as static files with directory indexes and the Wasm MIME type. For subdirectories set BASE_PATH to e.g. `/lab` during build and preview. Run the CLI with `cargo run -p cli < fixtures/decay.json` in a POSIX shell. On Windows pipe the UTF-8 bytes with Node or use cmd input redirection.

## Build preview downloads

From a clean checkout after installing dependencies, run `pnpm package:preview` and `node scripts/check-preview.mjs` with Playwright Chromium installed. The packer rebuilds Wasm, creates static ZIPs for the domain root and `/EmergeNS2/`, collects dependency notices, packs the example extension and review materials, and writes SHA-256 checksums in `target/preview`. It finishes with a root build for Compose. The smoke test opens each ZIP in an isolated browser, runs the example and checks for unexpected network requests. Publishing remains a separate release decision.

## GitHub Pages

The Pages workflow publishes the browser workbench from `main` at [benkuper.github.io/EmergeNS2](https://benkuper.github.io/EmergeNS2/). Lab services require a separate deployment. See [lab instructions](docs/lab.md).

## Validation

After building, run `cargo test --workspace`, `pnpm check`, `pnpm test`, `pnpm exec playwright install chromium` and `pnpm e2e`. To repeat browser coverage locally, install the WebKit and Firefox browsers with Playwright and run `pnpm exec playwright test --browser=all --workers=3`. The lab test uses an explicit LAB_TEST_TOKEN and a live lab. See [lab instructions](docs/lab.md). Regenerate wire contracts with `pnpm generate` and the progress table with `pnpm status`.
