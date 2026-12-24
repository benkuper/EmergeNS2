# EmergeNS 2

A local-first reaction network workbench with a Rust simulation engine.

[Delivery status](STATUS.md) · [Plan](EmergeNS-Implementation-Plan.md) · [Acceptance checks](Backlog.csv) · [Scientific conventions](docs/science.md) · [Design kit](design-kit/README.md)

Development preview. Scientific conventions and release evidence require review.

[Capability matrix](docs/support.md) · [Using extensions](docs/extensions.md) · [Simulation methods](docs/dynamics.md) · [Lab deployment](docs/lab.md) · [Analysis](docs/analysis.md) · [Review packet](docs/review/README.md)

## Build and run

Use Node 22.14+ and pnpm 10.34.10, Rust 1.95 and a native linker.

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.114 --locked
pnpm install --frozen-lockfile
pnpm build
pnpm dev
```

Serve `apps/web/build` as static files with directory indexes and the Wasm MIME type. For subdirectories set BASE_PATH to e.g. `/lab` during build and preview. Run the CLI with `cargo run -p cli < fixtures/decay.json` in a POSIX shell. On Windows pipe the UTF-8 bytes with Node or use cmd input redirection.

## Validation

After building, run `cargo test --workspace`, `pnpm check`, `pnpm test`, `pnpm exec playwright install chromium` and `pnpm e2e`. Regenerate wire contracts with `pnpm generate` and the progress table with `pnpm status`.
