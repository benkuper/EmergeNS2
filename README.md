# EmergeNS 2

A local-first reaction network workbench with a Rust simulation engine.

[Delivery status](STATUS.md) · [Plan](EmergeNS-Implementation-Plan.md) · [Acceptance checks](Backlog.csv) · [Scientific conventions](docs/science.md) · [Design kit](design-kit/README.md)

Development preview. Scientific conventions and release evidence require review.

[Capability matrix](docs/support.md) · [Using extensions](docs/extensions.md) · [Simulation methods](docs/dynamics.md) · [Lab deployment](docs/lab.md) · [Analysis](docs/analysis.md) · [Review packet](docs/review/README.md)

## Desktop downloads

Download EmergeNS2 from the [workbench home page](https://deniskup.github.io/EmergeNS2/). The desktop app starts a private Lab on your device with durable runs, studies, Z3, and msolve. The workbench, Lab, example projects, and Wasm engine are included for offline use.

- **Windows x64**. Run the portable executable on systems with WebView2. The per-user installer uses the existing runtime or downloads WebView2 automatically if it is missing.
- **macOS Universal**. Open the disk image and drag EmergeNS2 to Applications. The app supports Intel and Apple Silicon on macOS 15 or later. Gatekeeper can block builds published without Developer ID signing and notarization.
- **Linux x64**. Mark the AppImage executable and launch it. On systems without FUSE, extract the Linux archive and launch `AppRun` from the extracted directory. CI builds the bundles on Ubuntu 24.04.

The app opens in a native window. Choose **Workbench → Open in browser** to use your default browser. Keep EmergeNS2 running while you use the browser or run Lab jobs. Both views use the same local Lab queue and retain drafts in separate storage profiles. Use **Save JSON** or **Archive** to transfer projects between them.

## Feature matrix

**✓ Available** · **◐ Limited or optional** · **— Unavailable**

| Feature | Browser on this device | Connected Lab |
| --- | --- | --- |
| Euler, noise, and Gillespie simulation | ✓ | ✓ |
| Parameter sweeps and run batches | ◐ Device and output limits | ✓ Larger batches within Lab quotas |
| Spatial diffusion | ◐ Deterministic 2 × 2 Euler grid | ◐ Deterministic grids, with larger models subject to Lab quotas |
| Finish a run after closing the workbench | — | ✓ Reconnect with the job ID |
| Potential autocatalytic cores (PACs) | ✓ Exact discovery. Z3 accelerated on GitHub Pages | ✓ Core studies. Z3 discovery with the solver profile |
| Kinetic core checks (CACs) | ✓ Numerical checks. ◐ Exact grid verification on GitHub Pages | ✓ Numerical studies. ◐ Exact grid verification with the solver profile |
| Realized core activity (RACs) | ✓ Inspect recorded runs | ✓ Open recorded Lab runs in the workbench |
| Steady states and stability | ✓ Numerical search and stability analysis | ✓ Durable studies. ◐ Polynomial search with the solver profile |
| Escape ensembles and NEP paths | ◐ On-device study budgets | ✓ Durable jobs for supported studies |
| Offline work | ✓ After the app assets are cached | ◐ The desktop app bundles an offline Lab. A remote Lab needs a connection |
| Extension scripts and packages | ✓ Run on this device | ✓ Run in the workbench on this device |

The desktop app includes a private Lab on your device. Both the desktop window and its browser view can submit durable jobs to it. See [simulation methods](docs/dynamics.md), [analysis](docs/analysis.md), and [Lab deployment](docs/lab.md) for model requirements and compute limits.

## Build and run

### Linux quick start

Run the launcher from a fresh clone on a glibc-based Linux x86-64 or ARM64 machine.

```sh
git clone https://github.com/deniskup/EmergeNS2.git
cd EmergeNS2
./launch-linux.sh
```

Open the loopback URL printed by Vite, or pass `--open` to open it in your browser. Press Ctrl+C to stop the server. The first run downloads Node, pnpm, Rust, and wasm-bindgen into the clone, and provisions a compiler if needed. It requires internet access and standard Linux utilities, including `curl` or `wget`. No `sudo` or manual toolchain setup is required. Later launches reuse the downloaded tools.

Run `./launch-linux.sh --server --open` to also start the local Lab. Its first run builds the API and job runner and initializes PostgreSQL. See [local lab setup](docs/lab.md#local-development).

### Manual setup

Use Node 22.14+, pnpm 10.34.10, Rust 1.95 via rustup, and a native linker.

Run the web app from the repository root.

- `pnpm dev` runs simulations in the browser with Wasm.
- `pnpm dev --server` starts local PostgreSQL, the Rust Lab API, the job runner, and Vite. It also enables Z3 and msolve when the local solver setup succeeds. Open the loopback Vite URL and click **Run** or **Analyze**. See [local lab setup](docs/lab.md#local-development).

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

Run `pnpm package:desktop` on the target operating system to produce its Tauri bundle and SHA-256 checksum in `target/desktop/downloads`. Install the [Tauri build prerequisites](https://v2.tauri.app/start/prerequisites/) for the host. Linux build hosts need the `z3` and `msolve` packages. macOS build hosts need Homebrew's `msolve` and `dylibbundler`. To build the macOS universal bundle, install both Rust targets and use `pnpm package:desktop --lab-only` on the other Mac architecture. Copy its `target/desktop/lab/darwin-*` directory into the packaging machine's `target/desktop/lab`.

GitHub Pages publishes the browser workbench on pushes to main. Desktop downloads for Windows, Linux, and macOS are available through GitHub Releases. For signed and notarized Mac downloads, configure `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, and `APPLE_TEAM_ID` as Actions secrets. See [Tauri’s macOS signing guide](https://v2.tauri.app/distribute/sign/macos/).

## GitHub Pages

The Pages workflow publishes the browser workbench from `main` at [deniskup.github.io/EmergeNS2](https://deniskup.github.io/EmergeNS2/). Lab services require a separate deployment. See [lab instructions](docs/lab.md).

Version tags such as `v1.0.0` and `v1.0.0b1` publish desktop packages and checksums as regular [GitHub Releases](https://github.com/deniskup/EmergeNS2/releases). Ask Codex to “push a new version” or “push a new beta” to use the [repository release skill](.agents/skills/emergens-release/SKILL.md). You can also specify a version, such as `1.0.0b3`.

Windows and Linux publish first. The **Release macOS** workflow then adds the universal disk image and checksum to the same release after smoke tests on Apple Silicon and Intel. While the macOS build is pending, the release table shows its status. Use **Re-run failed jobs** in the macOS run to reuse completed jobs, or start a fresh macOS-only run on the release tag. The tag must contain the workflow.

```sh
gh workflow run release-macos.yml --ref v1.0.0b2
```

## Validation

After building, run `cargo test --workspace`, `pnpm check`, `pnpm test`, `pnpm exec playwright install chromium` and `pnpm e2e`. To repeat browser coverage locally, install the WebKit and Firefox browsers with Playwright and run `pnpm exec playwright test --browser=all --workers=3`. Set `LAB_TEST_URL` to include live Lab browser tests. See [lab instructions](docs/lab.md). Regenerate wire contracts with `pnpm generate` and the progress table with `pnpm status`.
