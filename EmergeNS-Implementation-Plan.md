# EmergeNS web implementation plan

**Decision.** Build a new Svelte 5 workbench and an independent Rust simulation engine. Publish one static web application. A self-hosted installation serves the same files and adds a Rust API, durable jobs and native solvers. Users decide where each computation runs.

**What counts as parity.** Researchers must be able to ask the same scientific questions, control the methods, inspect the evidence and reproduce their runs. The combined product should cover all supported desktop workflows. The static edition must be useful on its own for all routine work, including locally installed extensions. It may have tighter limits and fewer guarantees for advanced searches. Do not equate an approximate answer with an exhaustive one.

**What to leave behind.** Start with a new project format, units, APIs and interface. Budget no time for JUCE, the existing C++ implementation, desktop window layouts, exact floating-point agreement or reading and writing legacy `.ens` files. Use the existing application as a requirements reference. A legacy importer could later be an optional community extension.

### Reading guide

- **Research and product**, see [demonstration](#1-the-first-demonstration), [feature matrix](#2-feature-inventory-and-release-contract) and [scientific methods](#7-numerical-implementation-and-solver-strategy)
- **Application development**, see [architecture](#3-architecture-and-ownership), [data model](#4-data-contracts-and-persistence), [extensions](#5-the-extension-system) and [compute providers](#6-one-execution-interface-for-both-deployments)
- **Delivery**, see [validation](#8-performance-reproducibility-and-release-tests), [milestones and effort](#9-delivery-sequence-and-staffing) and [scope decisions](#10-scope-decisions-that-protect-the-schedule)

## 1. The first demonstration

A researcher opens the static site from a subdirectory on an ordinary HTTPS host. They create two species and a reaction, change a rate, run a simulation, inspect its curve and save the project. They paste a script that doubles selected starting concentrations. The app shows the proposed edits, applies them together and offers Undo.

They then install a package from disk. It adds a starting-levels file format, a threshold monitor and a calculation for the first recorded sample at or above a specified level. They attach a monitor to a species, run again, view its result and export the settings. Reloading the site restores the project and extension without a login. Importing the project into a clean browser prompts for any missing extension.

Finally, they open the same project in a server deployment. The familiar Run control now offers a remote batch. They see the exact inputs that will leave their device, submit once, close the tab, return later and compare the results with the local run. Switching off the API leaves all local tools available.

**Build this flow before expanding the feature list.** It tests the project model, extension system, deployment boundary and scientific engine together. The first remote implementation can use the same simple deterministic model as the browser.

## 2. Feature inventory and release contract

The inventory comes from [EmergeNS revision 6df9cd9](https://github.com/deniskup/EmergeNS/tree/6df9cd9a2e7a0328abe0a78e6b7907d15a078e62/Source). The [simulation code](https://github.com/deniskup/EmergeNS/blob/6df9cd9a2e7a0328abe0a78e6b7907d15a078e62/Source/Simulation/Simulation.cpp), [study runner](https://github.com/deniskup/EmergeNS/blob/6df9cd9a2e7a0328abe0a78e6b7907d15a078e62/Source/Engine/EmergeNSEngine.cpp) and [project notes](https://github.com/deniskup/EmergeNS/blob/6df9cd9a2e7a0328abe0a78e6b7907d15a078e62/TODO.txt) describe the baseline. Confirm the intended scientific behavior with a domain maintainer in milestone M0. Treat unfinished commands and known defects as design questions.

| Workflow | Static site, no application server | Server enhancement | Acceptance evidence |
|---|---|---|---|
| Model design | Editable species and reaction tables, graph, stoichiometry, sources, sinks, chemostats, rates, energy barriers and reversibility. Derive rates or barriers in a declared mode. | Optional private model library and revision links. | Editing any view updates every other view. Rename preserves references. Invalid units and ambiguous rates block execution. |
| Generation and statistics | Seeded generation by level, composition, reaction density and inclusion rules. Summarize generated networks. | Parallel generation and parameter sweeps. | A saved recipe and seed reproduce the same network with the same generator version. |
| Dynamics | Fixed-step Euler, noisy concentration trajectories and Gillespie events. Start, pause, resume, stop, restart, detect equilibrium and choose sample times. | Native execution for long runs, ensembles and restarts after disconnection. | Analytical and statistical test cases pass. Distinguish an event from a plotted sample. |
| Comparison | Multiple initial conditions, phase portraits, aligned trajectories, summary statistics and CSV tables. | Larger batches, shared results and scheduled retention. | Users reproduce a plotted quantity from exported data and identify its run. |
| Space | Patch selection, grid editing, diffusion, playback and per-patch time series. | Larger grids with memory-aware scheduling. | Closed diffusion preserves total amount within tolerance. Replay and exported samples agree. |
| Autocatalysis | Load or find candidate cores, bound small searches, validate witnesses, plot activity and seed a run from a witness. | Native Z3 for larger PAC, multi-PAC and CAC searches with explicit bounds. | Returned witnesses satisfy the stated constraints. Partial searches retain their limits. |
| Steady states | Numerical candidates, residuals, linear stability, eigenmodes and restart from a selected state. | Polynomial-system solving via msolve for supported models, including stronger root coverage where justified. | Re-evaluate every candidate in the original equations. Show assumptions, completeness and marginal stability. |
| Advanced studies | Small first-escape ensembles and non-equilibrium potential (NEP) path optimization with convergence diagnostics. | Long-running ensembles, more starting paths, durable progressive results. | Known test landscapes and independent review of the study definitions. |
| Extensibility | Scripts, new item types, transformations, formats, charts and bounded calculations work offline after assets are installed and cached. | Approved compute packages and operator-installed native solver providers. | The same extension package loads in both deployments. Missing providers remain explicit. |
| Automation | Local reproducible run recipes, project archives and machine-readable outputs. | Authenticated API and Rust CLI that accept the same recipe. | The CLI and web app produce comparable result manifests. |

**Release rule.** No row is complete until it has a fixture, an automated check and a documented scientific interpretation. The initial public release can be smaller. Label it a preview until the full matrix passes. Exact polynomial enumeration, unattended execution and multi-user persistence are explicit server advantages. If complete offline solver coverage becomes essential, schedule a separate feasibility study for those methods.

### Scientific decisions to make during M0

1. **Time and units.** Use seconds internally, explicit concentration and volume units, and a documented amount-to-count conversion. Preserve exact decimal input text for algebraic analyses. Define what happens when duration is not a multiple of the requested step.
2. **Method combinations.** Separate deterministic, noisy and event-based methods. Let users compare them on a common observation grid. Document whether any study requires actual coupling between them. If so, specify an event ordering and add a separate method with a fixture before claiming parity. Avoid silently applying single-patch rules to spatial events.
3. **Boundary conditions.** Define which species remain fixed, how external flows contribute to totals and how repeated reactants affect stochastic rates. Make unsupported combinations visible in the editor.
4. **Scientific definitions.** Freeze witness inequalities, minimality, energy conventions, activity scores, equilibrium criteria, escape basins and NEP objective functions in short, versioned specifications. Use the [published definitions of potential and consistent autocatalytic cores](https://pmc.ncbi.nlm.nih.gov/articles/PMC12067211/) alongside maintainer review. Specify what a successful result can claim.

## 3. Architecture and ownership

```mermaid
flowchart TD
    UI["Svelte workbench"] --> Commands["Validated project commands"]
    UI --> Host["Extension host"]
    Host --> Guest["Isolated scripts and Wasm"]
    Guest -->|Proposals| Host
    Host --> Commands
    Commands --> Store["Local projects and results"]
    Commands --> Router["Execution policy"]
    Router --> Local["Rust and Wasm in a worker"]
    Router -->|Optional and approved| API["Rust job API"]
    API --> Queue["PostgreSQL job queue"]
    Queue --> Native["Native Rust and solver workers"]
    Local --> Results["Result manifest and chunks"]
    Native --> Results
    Results --> Store
```

Local results go straight to the project. Remote results stay on the server until the client requests their manifests or selected chunks. Extensions interact only through the host.

Build a pnpm workspace and a Cargo workspace in one repository. Publish the web app, engine, schemas and example extensions together for the first major release. Keep version numbers independent where compatibility differs.

| Directory | Owner and responsibility | Boundary |
|---|---|---|
| `apps/web` | SvelteKit routes, workbench, example browser, extension manager and local repository | Can call application commands and providers. Never mutates solver state. |
| `packages/contracts` | Versioned JSON Schemas, generated TypeScript, shared fixtures and error codes | The public data contract. Reject undocumented breaking changes in CI. |
| `packages/workbench` | Command dispatcher, undo journal, selection, result catalog and provider routing | No Svelte components or network endpoints in business rules. |
| `packages/extension-sdk` | Author types, manifest validation, mock inputs, package builder and test runner | The only public integration surface for extensions. |
| `packages/extension-host` | Permission broker, isolated runners, contribution registry and UI renderer | No package gets direct access to app stores or user credentials. |
| `crates/model` | Rust domain types, units, semantic checks and compilation into indexed arrays | No browser, database, filesystem or service dependency. |
| `crates/engine` and `crates/analysis` | Integration methods, events, grid diffusion, study logic, analysis and checkpoints | Testable on native Rust. Use the same code in the browser when supported. |
| `crates/web-bindings` and `crates/cli` | Thin wasm-bindgen wrapper and native command runner | Adapt data, cancellation and outputs. No duplicate kinetics. |
| `services/api` and `services/runner` | Axum API, job leases, quotas, native execution and artifacts | API handles requests. Worker processes perform computation. |
| `extensions` and `fixtures` | First-party tools, scientific test cases, SDK demonstrations and expected outcomes | Build ordinary tools against the same public contracts as community packages. |

### Web application

Use **Svelte 5, SvelteKit, TypeScript, Vite and [adapter-static](https://svelte.dev/docs/kit/adapter-static)**. Prerender the home page, examples, documentation and workbench shell. Initialize workers, storage and other browser-only facilities on the client. Use a fixed workspace route with a fragment or query for local navigation so a static host needs no catch-all routing. Test both a domain root and a nested base path. Avoid mandatory SvelteKit server routes and server actions.

Keep the model tree or graph on the left, the active editor or result in the center and a contextual inspector on the right. Make side panels collapsible. Keep run controls, location, progress and warnings visible during computation. Use Svelte runes for view state, selection and small summaries. Keep numerical arrays in the worker or in non-reactive buffers. Render keyboard-accessible tables for all graph edits and chart data.

Use [uPlot](https://github.com/leeoniya/uPlot) for time series. Draw phase trajectories in point order and patch grids with Canvas 2D. Lazy-load [Cytoscape.js](https://js.cytoscape.org/) for the graph. Use separate species and reaction nodes so many-to-many reactions preserve identities and stoichiometric coefficients. Defer WebGPU until a specific workload shows a measured benefit.

### Engine

Use Rust for the shared numerical and validation layer because two runtimes need the same model semantics. Keep file dialogs, visualizations, extension orchestration and most format work in TypeScript. Build the browser library for `wasm32-unknown-unknown` with [wasm-bindgen's web target](https://wasm-bindgen.github.io/wasm-bindgen/examples/without-a-bundler.html). Load it in a dedicated module worker. The native CLI and server link the same crates directly.

A single-threaded Wasm engine is the baseline. It works without cross-origin isolation. Use per-run workers for independent tasks within a measured memory budget. Use Rayon in the native build for independent ensembles. Treat [threaded browser Wasm](https://docs.rs/wasm-bindgen-rayon/latest/wasm_bindgen_rayon/) as an optional second build. Never make shared memory a prerequisite for the ordinary static site.


## 4. Data contracts and persistence

**One source of truth.** Every edit becomes a validated command against a model revision. An extension submits proposals through the same command dispatcher as a built-in form. The dispatcher checks grants, expected revision, schema, units, references and scientific invariants. It applies the whole change as a single transaction with an inverse for Undo. Reject stale or partially invalid changes and show a useful error. A running study retains its frozen inputs.

| Object | Minimum information | Lifetime |
|---|---|---|
| Project | Format version, stable ID, models, recipes, extension lock, view preferences and result references | User-editable and portable |
| Model revision | Species, reactions, topology, units, constants, custom items and canonical content digest | Immutable once referenced by a run |
| RunSpec | Revision digest, method and version, parameters, initial state, seed and RNG ID, duration, output request, extension digests and precision | Same logical input for web, CLI and server |
| Compiled model | Dense indices, sparse reactant and product offsets, dependency lists, patch neighbors and validated expressions | Rebuildable cache, keyed by revision and compiler version |
| RunState | Clock, counts or concentrations, RNG state, pending event, method buffers, step number and sampling cursor | Private to each run. Serialize only for compatible checkpoints. |
| Result manifest | Input digest, actual provider and versions, warnings, termination reason, numerical evidence, units, chunk index and checksums | Immutable. Compare independently of UI choices. |

Use JSON Schema 2020-12 as the wire contract. Generate TypeScript types and verify Rust Serde round trips against common examples. Precompile first-party validators with [Ajv](https://github.com/ajv-validator/ajv). Use a limited, interpreted schema subset for untrusted extension forms. Disallow remote references, user-defined executable validators and unrestricted regexes. Encode large seeds as decimal strings, reject non-finite numeric inputs, define stable ID ordering and normalize units before hashing. Exclude panel layout, colors and timestamps from scientific cache keys.

**Browser storage.** Keep revisions, settings, small results and extension packages in IndexedDB. Store large immutable chunks in the [origin private file system](https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system) when supported, with a bounded IndexedDB fallback. Write a chunk before committing its index entry. Clean up orphaned chunks on startup. Detect quota pressure before starting a large job and offer a smaller output request. Explain [browser storage eviction](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria) and provide downloads.

**Offline assets.** A service worker caches a versioned set of app files, the Rust engine and explicitly installed local tools. Offer “Make available offline” and show which modules are ready. Keep active runs on their original build until they finish. Invalidate the app and Wasm together on upgrade. Exclude API responses and private job artifacts from automatic caching. Test a fresh static session with the API absent separately from a later session with the network disconnected.

**Portable format.** Use a plain `project.json` for model-only work and a ZIP-based `.emergens` archive for projects with results. Put `project.json`, `extensions.lock.json`, `runs/<id>/manifest.json` and optional binary chunks inside. Use little-endian arrays with explicit type, shape and unit metadata. Keep installed executable packages separate. Check entry paths, compressed and expanded size, item counts and checksums before loading. New-format migrations operate on a copy and retain unknown namespaced data.

## 5. The extension system

The design should be easy to try within a minute and strong enough for a lab to maintain a feature across releases. Begin with the author workflow and implement the built-in TSV adapter and threshold monitor through it. If either requires private access, revise the public contract before publishing SDK v1.

### Three ways to contribute

| Level | Author experience | Appropriate work |
|---|---|---|
| Script | Paste a single JavaScript function, select an input, preview the result and save as a command. No build tools. | Transform selections, export a table, summarize a run or generate a batch recipe. |
| Package | Create a folder with a manifest, bundled JavaScript or TypeScript output, JSON schemas, tests and optional Rust Wasm. Install a ZIP locally. | New model items, importers, custom studies, inspectors, calculators and result views. |
| Compute provider | Implement a versioned analysis interface. A deployment operator registers a reviewed native binary or pinned container. | Large solvers or specialized libraries that cannot run efficiently in the browser. |

**The key distinction is what an extension can change.** A custom annotation can be displayed without altering any calculation. A custom observer consumes samples. A model item that affects kinetics must compile to a validated engine representation or declare a compatible provider. Without that declaration, the host cannot safely run the model.

### Example A. A script that edits the current selection

The author chooses “New command” in the script editor. The template supplies a read-only model snapshot and selected IDs. This is the entire script.

```js
export default ({ model, selectedIds }) => ({
  kind: "changes",
  baseRevision: model.revision,
  ops: model.species.filter(s => selectedIds.includes(s.id))
    .map(s => ({ op: "setInitial", speciesId: s.id, value: s.initial * 2 }))
});
```

The host presents a before-and-after table. Applying the command changes one revision. A stale selection or an invalid value leaves the project untouched. The example uses a simplified projection of the project model. Author-facing types must stay stable even if the internal Rust layout changes.

### Example B. A package that adds a workflow

The companion design kit includes a manifest with five contributions. The importer takes a user-selected UTF-8 TSV file and proposes starting values by species ID. The exporter returns a named download. A schema defines a custom threshold monitor. The analysis consumes its settings and a selected time series. A command demonstrates bulk edits. The reported metric is the first **recorded sample** at or above the threshold. A missed threshold yields `notObserved`. Interpolation would be a different analysis.

| Extension point | Host input | Allowed output and checks |
|---|---|---|
| Import | Explicitly selected bytes or bounded chunks, optional model projection, declared mapping options | New document or atomic change list, field-level errors and preview. No implicit file access. |
| Export | Selected entities, result columns or a project projection with granted fields | Named bytes or output chunks. The host chooses the final download destination. |
| Item type | Namespaced type ID, schema version, properties, reference picks and declared scientific effect | Host-generated inspector, validation, serialization, migration and optional compilation. |
| Command or generator | Selection, parameters, optional seeded random stream and requested projection | Proposed edits, generated subgraph or recipe. Check duplicate IDs and reference integrity. |
| Analysis or study | Run manifest, selected data chunks, parameters and a bounded task budget | Typed scalars, tables, trajectories, diagnostics or child run proposals. Require approval and limits for batches. |
| Result view | A projection of a result plus selection events | Declarative chart, table, inspector or grid specification. Route interactions through named commands. |
| Physics or numerical method | Declared species references, units, expression tree or approved engine interface | Validated model expansion, compiled rate expression or versioned engine provider. Explicitly advertise supported methods. |

### How custom items enter the engine

1. **Register.** A type like `org.example.feeds/pulse` declares a schema, stable references, units, version and `effect: model`. A saved item has an instance ID, type ID, schema version and properties. The host renders fields and handles copy, paste, deletion and reference repair.
2. **Compile once.** A pulse item expands into a scheduled change to a named species. A custom reaction may instead produce a typed expression tree. Support a small list of arithmetic operators, parameters, species lookups and bounded functions. Validate dimensions, bound expression depth and reject unresolved references.
3. **Run efficiently.** Rust compiles the expression to an indexed evaluation plan. Never call arbitrary JavaScript from each reaction or time step. A separate stochastic propensity must be specified for event methods. A concentration expression alone is insufficient. Mark polynomial, differentiable and stochastic compatibility explicitly.
4. **Preserve provenance.** Save the source item, compiled representation digest and package version. Map derived reactions back to the originating item. Invalid or missing physics disables affected runs. Missing display extensions leave data accessible. Cached results remain readable with a warning.
5. **Support larger work.** Allow bounded Rust Wasm analysis packages to process blocks of arrays through a small, versioned binary interface. Add specialized integrators through reviewed providers after the core method interface stabilizes. A free-form numerical plugin must specify conservation assumptions, checkpoint support, supported deployments and validation examples.

### Extension lifecycle and trust

- **Authoring.** Provide a script editor with completion, sample inputs, console output, execution limits and a diff viewer. Publish proposed CLI commands `emergens-ext init`, `test`, `pack` and `inspect`. Scaffold a TSV adapter, a custom observer and a Rust analysis. Ship a local mock host with the SDK.
- **Discovery.** Support installation from disk first. Add a static JSON catalog later. Include ID, API major, version, contribution IDs, required grants, dependencies, digest and supported runtimes. Reject duplicate IDs, incompatible versions and dependency cycles. Require approval for new grants and upgrades. A digest pins content but does not establish publisher trust.
- **Compatibility.** Lock exact package versions and hashes per project. Keep the public SDK independent of Rust internals and Svelte component state. Add explicit migrations, rollback and export of unknown records. In safe mode, bypass all third-party code and retain raw data. Never auto-install or execute scripts embedded in a shared project.
- **UI.** Start with declarative forms, plots, tables, context menus and linked selections. Do not mount arbitrary uploaded Svelte components inside the app. For genuinely bespoke UI, support reviewed components compiled into a distribution. A later untrusted UI system needs a separate isolation review and narrow message protocol.
- **Distribution.** Treat development packages, verified catalog packages and deployment-managed providers as different trust levels. Display the selected version and permissions. Allow disabling a package without opening its code. Extensions may work locally even if the server administrator has never approved them.

### Runtime isolation

A [Web Worker can make network requests](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers). Use it to keep the interface responsive. Put community JavaScript inside a restricted interpreter within a disposable worker. A practical starting dependency is [QuickJS compiled to Wasm](https://github.com/justjake/quickjs-emscripten), which exposes memory and interrupt controls. This is a third-party JavaScript interpreter. Use Rust for the new engine and compiled extensions. Test interpreter download size, startup cost, modules, deadlines and cleanup before committing to the SDK.

Pass only serialized values and a minimal capability broker. Deny ambient network, credentials, DOM, persistent storage, wall-clock time, dynamic imports and filesystem access. Provide a seed explicitly when needed. Validate requests and outputs in the trusted host. Cap script size, CPU time, memory, output bytes and nested job count. Start with a proposed 1-second deadline, 32 MiB guest heap and 4 MiB output for short commands. Give large streams a separate chunk protocol. A supervisor must terminate a hung worker independently of the interpreter. Review the dependency and threat model before permitting public installs.

For compiled community packages, validate the module, imports, memory and table maxima before instantiation. Allow only the documented host calls, bound copies, terminate on timeout and run in a separate worker. Use a simple core Wasm interface with an SDK wrapper for input allocation, one bounded operation, output copy and disposal. Exclude WASI and arbitrary JavaScript glue from the community package ABI. On servers use [Wasmtime](https://docs.wasmtime.dev/security.html) with memory limits, [fuel or deadlines](https://docs.wasmtime.dev/examples-interrupting-wasm.html) and process isolation for approved modules. Never forward a local script for automatic execution on a server.

**Fallback that preserves extensibility.** A local JavaScript package can compile a custom item to standard operations, submit those operations with user permission and analyze the returned data locally. The server validates the compiled model independently. It need not trust, install or execute the author’s JavaScript.


## 6. One execution interface for both deployments

Build the following provider interface in TypeScript. The browser worker and HTTP client both implement it. A provider ID identifies where the run lives. Method and version belong to the immutable RunSpec.

```ts
interface ComputeProvider {
  describe(): Promise<Capabilities>
  estimate(spec: RunSpec): Promise<Estimate>
  submit(spec: RunSpec, requestId: string): Promise<JobRef>
  events(job: JobRef, after: number): AsyncIterable<JobEvent>
  cancel(job: JobRef): Promise<void>
  result(job: JobRef): Promise<ResultManifest>
  readChunk(job: JobRef, id: string): Promise<ArrayBuffer>
}
```

**Discovery.** Ship `deployment.json` next to the web bundle. A static install sets `apiBase` to null and makes zero API probes. A self-hosted install sets a same-origin path such as `/api/v1`. Validate it against the installation’s allowed origin. Never read server destinations from project files. Fetch `GET /capabilities` on startup only for configured installations. Intersect returned capabilities with the user’s role and available extension providers.

```json
{
  "protocolMajor": 1,
  "providerId": "lab",
  "methods": [
    {"id":"core.euler","version":"1.0.0","checkpoint":true},
    {"id":"steady.polynomial","version":"1.0.0","requires":["polynomial","rational-input"]}
  ],
  "extensions": [],
  "limits": {"maxConcurrentJobs":2,"maxWallSeconds":1800},
  "retentionHours": 24
}
```

The numbers are illustrative deployment settings. Feature controls query support by method, model properties, memory and permission. A server returning a login screen, incompatible protocol or timeout must leave the local edition usable. Show precisely why an optional operation is unavailable.

| User choice | Routing rule |
|---|---|
| Local only, the default | Never send project data. Show fits locally, exceeds estimated budget or requires a missing capability. |
| Recommend automatically | Estimate locally. Prefer the device when compatible. If suggesting the server, show reason, payload, expected retention and limits before submission. |
| Run on server | Require a compatible method, approved extensions and explicit authorization. Transfer only the required model revision and inputs. |
| Connection interrupted | Keep the remote job ID and last event number. Query its status on reconnect. Never start a second job or silently switch mathematical methods. |

### Local execution details

1. Validate and compile once per revision. Pass compact arrays and IDs into Rust. Keep stable index maps and preallocate temporary buffers. Build separate reaction dependencies for event methods and patch neighbors for diffusion.
2. Expose `create`, `advance`, `sample`, `checkpoint`, `restore` and `dispose`. Execute a bounded work batch, return to the worker event loop, process cancellation, then schedule the next batch. Adapt batch size to a target of roughly 10–20 ms. Terminate unrecoverable jobs and mark their output incomplete.
3. Transfer dedicated result buffers to the UI with ownership transfer. Keep at most two pending preview frames. Coalesce obsolete previews but preserve requested export samples. Update visualizations around 10–20 times per second while computing.
4. Save checkpoints atomically with the model, engine and method versions. Include RNG state and pending events. A page may be suspended or closed. The local promise is resumability from the last compatible checkpoint. The server provides unattended execution.
5. Seed parallel trials by stable run index and generator version. Record the numerical precision, reduction order and method settings. Keep stochastic results independent of worker completion order.

### Server execution details

Use [Axum](https://docs.rs/axum/latest/axum/) with Tokio and SQLx, PostgreSQL, separate Rust worker processes and private file storage. Start with a persistent volume on a single server. Add S3-compatible storage when workers span hosts. Serve the static bundle and proxy the API under the same HTTPS origin. A single-machine Compose deployment is enough for the first lab installation.

| API operation | Contract |
|---|---|
| `POST /jobs` | Authenticated normalized RunSpec, input references and idempotency key. Return 202 and an owner-scoped job ID. Same key with different inputs returns a conflict. |
| `GET /jobs/{id}` | State, method, attempt, progress, timestamps, termination reason and available output. |
| `GET /jobs/{id}/events` | Server-sent events with monotonically increasing IDs and reconnection. Poll status if streaming is unavailable. Send metadata only. |
| `POST /jobs/{id}/cancel` | Idempotent cancellation request. The runner acknowledges at a safe boundary or the supervisor enforces a deadline. |
| `GET /jobs/{id}/result` and `/jobs/{id}/chunks/{key}` | Authorize each read, retrieve immutable manifests and stream binary results with checksums. |
| `DELETE /jobs/{id}` | Delete retained data under an explicit policy. Keep cancellation and deletion separate. |

**Scheduling.** Store jobs, attempts, leases, events, artifacts and approved providers. Claim queued rows in a short transaction with [PostgreSQL SKIP LOCKED](https://www.postgresql.org/docs/current/sql-select.html). Release the transaction before computation. Heartbeat the lease and recover abandoned attempts with bounded retries. Use an attempt token to prevent an expired worker from publishing over a newer result. Assume at-least-once execution. Publish a manifest once and reuse idempotent outputs. Separate deterministic input errors from infrastructure failures.

**Operations.** Require authenticated users or a lab identity provider for remote jobs. Check ownership per job, enforce project and resource quotas, restrict CPU, memory, processes, disk and duration, and disable network access for solver processes. Generate solver inputs from validated data, never from uploaded executable paths or raw commands. Use [fixed program invocations](https://cheatsheetseries.owasp.org/cheatsheets/OS_Command_Injection_Defense_Cheat_Sheet.html), per-attempt directories and [bounded containers](https://docs.docker.com/engine/containers/resource_constraints/). Keep inputs out of routine logs. Publish retention settings and verify the deletion sweep. A sandbox review is a prerequisite for accepting untrusted public computation.

**Cost model.** A static deployment pays for hosting and transfer. An installed server adds its base machine, storage, backups and CPU time. For example, 300 five-minute jobs using two cores consume 50 core-hours before overhead. Collect queue wait, CPU-seconds, peak memory, artifact bytes, errors and cancellation latency by method. Set budgets from those measurements. Avoid a separate message broker until the PostgreSQL queue becomes a measured bottleneck.

## 7. Numerical implementation and solver strategy

### Time evolution and space

Start with sparse mass-action equations, external flows, fixed species and explicit reversible channels. Preserve repeated reactant coefficients. Define whether the user supplies rate constants directly or derives them from energies, temperature and barriers. Prevent inconsistent simultaneous inputs. Provide Euler first as an inspectable baseline. Add an adaptive method only when accuracy tests justify it. Report underflow, invalid rates, divergence or a failed step with time and entity IDs. Never silently clamp a materially negative concentration.

For stochastic concentration runs, document the noise model and the treatment of boundaries. For Gillespie, compute event propensities from counts, test the zero-propensity case, preserve event times and stop at the specified horizon. Reuse propensity buffers. Profile a dependency graph before replacing the direct algorithm. Compare methods using shared output times without confusing the observation interval with the integration step.

For spatial runs, separate topology from state, precompute volume-aware exchange coefficients and specify grid geometry and boundaries. Use a second state buffer to avoid update-order bias. Check explicit diffusion stability before a run. Provide deterministic grid diffusion and independent nonspatial ensembles first. Gate combinations such as spatial stochastic events until validated. The [desktop space module](https://github.com/deniskup/EmergeNS/blob/6df9cd9a2e7a0328abe0a78e6b7907d15a078e62/Source/Simulation/Space.cpp) informs the user workflow.

### Autocatalysis and algebraic analysis

| Task | Static implementation | Extended implementation and evidence |
|---|---|---|
| Potential autocatalytic cores (PACs) | Enumerate bounded candidate supports and reaction directions. Prune structurally impossible candidates. Trial [microlp](https://docs.rs/microlp/latest/microlp/) for linear feasibility with normalization and a positive margin. Check minimality independently. | Use native Z3 for constraint enumeration and multi-core cases. Validate each returned witness. A floating-point feasibility failure alone cannot prove absence. |
| Consistent autocatalytic cores (CACs) | Verify supplied concentrations against the actual kinetics. Run bounded numerical witness searches for small candidates and report inconclusive outcomes honestly. | Use Z3 for supported nonlinear constraints, bounds and simultaneous witness searches. Track timeouts, unsupported laws and solver unknowns. |
| Cycle activity | Compute the agreed activity score from saved flows or at specified checkpoints. Highlight members and activation intervals. | Aggregate over many runs and return statistics linked to the source core and score version. |
| Steady states | Use damped Newton or trust-region iterations from multiple initial states. Remove fixed variables, account for conservation constraints, check residuals and deduplicate candidates. Try [nalgebra](https://docs.rs/nalgebra/latest/nalgebra/linalg/index.html) for linear solves and Schur decomposition. | For supported rational polynomial systems, derive and submit constraints to [msolve](https://github.com/algebraic-solving/msolve). Verify domains and roots against the original equations. Show any restrictions or loss of exactness. |
| Stability | Evaluate the Jacobian on the correct dynamic subspace. Show spectra, eigenmodes and a marginal category near zero real part. | Run larger factorizations natively, keeping the same tolerances, subspace definition and diagnostics. |

[Z3’s browser distribution](https://z3prover.github.io/api/html/js/index.html) needs shared memory and [cross-origin isolation](https://developer.mozilla.org/en-US/docs/Web/API/Window/crossOriginIsolated). Offer this as an optional local solver pack on suitable hosts. Detect support before downloading it and self-host its worker assets. Test COOP `same-origin` and COEP `require-corp` when enabling it. An ordinary static host still supports the bounded local methods. Enabling these headers does not require the job server.

**Result semantics.** Store termination and evidence independently. A completed numerical search can return zero candidates without proving that no solution exists. Use responses such as `witnessFound`, `noWitnessWithinBudget`, `provenUnsatUnderBounds`, `unknown` and `unsupported`, together with the algorithm, constraints, residuals and limits. A server is allowed to give a stronger answer only when the method supports it.

### Research studies

For [first escape](https://github.com/deniskup/EmergeNS/blob/6df9cd9a2e7a0328abe0a78e6b7907d15a078e62/Source/Studies/FirstEscapeTime.cpp), store the starting state, basin or boundary definition, horizon, observation rule and seed per trial. Distinguish a trajectory that never left during observation from a zero-time escape. Stream partial histograms and censored counts. The same study recipe can use ten local trials or a larger native ensemble.

For [NEP path studies](https://github.com/deniskup/EmergeNS/blob/6df9cd9a2e7a0328abe0a78e6b7907d15a078e62/Source/Simulation/NEP.cpp), specify the objective, stable and saddle endpoints, initial path, discretization, refinement and convergence tests before choosing the optimizer. Implement a small Rust reference calculation with action history, residuals and failure states. Compare several initial paths against an independently reviewed reference landscape. Keep this milestone separate from the editor and basic simulation release.


## 8. Performance, reproducibility and release tests

Treat every threshold here as a proposed design target. This plan does not report measured EmergeNS performance.

| Test | Fixture and measurement | Initial decision rule |
|---|---|---|
| Startup | Cold static site at 20 Mbps, 50 ms round trip on a documented reference laptop | Aim for an editable example in 3 seconds. Lazy-load graph, interpreter and advanced solver modules. |
| Interactivity | Pan, edit, zoom and cancel during a large run | Aim for 95th-percentile interaction time below 100 ms and cancel acknowledgement below 250 ms. Measure actual termination separately. |
| Calculation | Native release and browser Wasm builds, same seed, precision and outputs, plots disabled | Report steps or events per second. Investigate browser runs above twice native elapsed time. Do not promise this ratio for every model. |
| Output | Grow recorded species, times, runs and patches independently | Estimate bytes before starting. Keep the preview bounded. Stream export without a second full history in memory. |
| Script system | Empty command, TSV import, threshold analysis and deliberately non-terminating test fixture | Measure cold and warm cost separately. Reclaim resources after failure and keep unrelated runs alive. |
| Service | Concurrent short and long jobs, cancellation, expired lease, reconnect and a full output disk | Enforce per-user limits, publish a single winning attempt and provide actionable errors. |

**Memory example.** At 64-bit precision, 100 species × 10,000 saved times × 100 patches × 8 bytes requires 800 MB just for concentrations. One patch requires 8 MB. Twenty full copies of the larger result would take 16 GB. Reduce output density, store only requested observables or stream chunks. Do not silently enlarge the scientific integration step to fit a plotting budget.

**Benchmark suite.** Generate small, medium and large networks with 10, 100 and 1,000 species, varying reaction counts independently. Include a sparse chain, a high-degree network, a long event trajectory and a spatial case. Record browser, hardware, build profile, model digest, memory, output volume and cold/warm status. Use sufficient repeated trials to report median and p95. Test Chromium, Firefox and WebKit plus at least one real low-memory device. Establish a measured local envelope for each method before offering routing advice.

**Scientific validation.** Use new fixtures rather than a desktop-file corpus. Test exponential decay against its analytical solution and check Euler convergence as the step shrinks. For a closed reversible pair, test equilibrium and conserved amount. For stochastic decay, compare expected means and variances over multiple seeded ensembles with predeclared confidence bands. For a restart, compare against an uninterrupted run of the same version. Test solver results independent of enumeration order. Agree absolute and relative tolerances per observable before comparing providers. Near sensitive bifurcations compare the stated observables and classification, with an explicit uncertainty band.

**Continuous integration.** Run Rust unit and property tests, native and Wasm fixture comparisons, TypeScript checks, Vitest adapter tests, Playwright workflows and extension conformance tests on every candidate release. Include fresh-profile, denied-permission, interrupted-upload, corrupt-archive, missing-plugin and stale-worker cases. Pin dependencies and toolchains, publish schema versions and retain the prior deployment for rollback. Review licensing of any reused assets, libraries and distributed solvers before release.

## 9. Delivery sequence and staffing

The companion `Backlog.csv` has 40 work items with dependencies, a responsible workstream and an observable acceptance check. Its 201 person-days are a rough decomposition for prioritization. Revisit them after the pilot. The estimates assume experienced contributors, an available science reviewer, one initial lab deployment and no legacy file work. Algorithm research, independent validation and production operations can substantially increase the total.

| Milestone | Work items | Base person-days | Deliverable and exit criterion |
|---|---|---:|---|
| M0. Resolve the main risks | EN-01 to EN-05 | 13 | Agree method definitions, run analytical decay in Rust and Wasm, demonstrate a static build and terminate a stuck script. |
| M1. Prove the architecture | EN-06 to EN-11 | 24 | Complete the two-species demonstration, five extension contributions and a private remote trial with one method. |
| M2. Release a static preview | EN-12 to EN-19 | 40 | Build, generate, simulate, inspect, extend, save and reopen a project without an API. |
| M3. Broaden local research tools | EN-20 to EN-25 | 35 | Validate noise, events, phase views, diffusion, replay and a bounded Rust Wasm analysis extension. |
| M4. Release a server deployment | EN-26 to EN-31 | 29 | Submit authenticated jobs, enforce quotas, reconnect and retrieve results after a worker restart. |
| M5. Complete scientific parity | EN-32 to EN-40 | 60 | Validate core searches, steady states, NEP and escape studies. Publish the evidence and capability matrix. |

**Sequencing.** Begin M4 identity and job work after the M1 provider experiment. Start local analysis work once the core reaction model is stable. Native solver integration depends on the isolated runner. M3 and M4 can overlap. M5 contains the most uncertain numerical work. Test an early small NEP case and a polynomial solver case in the first month if either is essential to adoption.

**Planning range.** Budget roughly 1.5–2 times the base effort until the technical trials reduce uncertainty, about 300–400 person-days. With two full-time engineers contributing a combined ten person-days per week, that is about 30–40 working weeks before vacations, reviewer delays and scheduling constraints. The static preview accounts for 77 base person-days including the early server experiment. Re-estimate at M1. A solo developer should keep the remote prototype small and prioritize M2.

**Re-estimation rule.** Count time spent on each risk during M0 and M1. If compilation of custom items, guest isolation or numerical methods needs an additional research iteration, record that work separately. Keep the public preview independent of advanced solver delivery. The optional isolated-browser Z3 pack, cloud model library and custom compiled UI are outside the base estimate.

**Suggested roles.** One engineer owns Svelte, the extension experience and local storage. A second owns Rust, simulation and provider execution. A domain maintainer approves scientific definitions and fixtures throughout. Arrange an independent security review before a public package catalog or public compute service. Ongoing hosting and support are outside the build estimate.

### First ten working days for two engineers

| Days | Workbench and SDK | Scientific engine and execution |
|---|---|---|
| 1–2 | Set up the static site, workspace route, test deployment and first end-to-end test. | Write the time, unit and reaction conventions with the science reviewer. Create analytical fixtures. |
| 3–4 | Draft the project command API, selection model and permission dialog. | Define the wire types and implement a pure Rust decay step and compiler checks. |
| 5–6 | Exercise a script in a disposable interpreter and kill an unresponsive fixture. | Build native and Wasm versions. Compare time series and report startup and bundle size. |
| 7–8 | Implement the change preview, atomic apply and Undo. Wire an initial plot to sample messages. | Add worker batching, progress and cancellation. Record the first local provider trace. |
| 9–10 | Demonstrate a single-file command and mock extension inputs. Document missing SDK capabilities. | Verify time-step refinement, snapshot size and interrupted execution. Agree the next test cases. |

At the review, require a deployable static URL, one trace with independent expected values, one safe edit proposal and a list of unresolved risks. M1 covers the full packaged extension and remote job demonstration. Do not commit to a public completion date on the strength of the first prototype.

## 10. Scope decisions that protect the schedule

- **Keep in v1.** Desktop scientific workflows, an installable local extension system, a documented SDK, portable projects and an optional server profile. Give local execution a visible guarantee that users can test with the API disconnected.
- **Defer.** Real-time collaborative editing, a hosted extension marketplace, arbitrary third-party UI components, general Python notebooks, distributed cluster scheduling, GPU backends and compatibility with old project formats. Revisit based on concrete requests.
- **If users cannot upload models.** Keep all core tools local and distribute the Rust CLI and native providers for an institution’s own server. Preserve the same RunSpec and manifests.
- **If compute becomes the bottleneck.** Profile the engine, transfers, rendering and export separately. Optimize the measured bottleneck. Add native concurrency or an optional isolated browser build before introducing a second mathematical implementation.
- **If extension capabilities are insufficient.** Build a real example that cannot use the SDK. Add one narrowly scoped, versioned capability and its conformance tests. Avoid exposing internal Svelte state, arbitrary process execution or general database access.

**Recommended first commitment.** Fund M0 and M1 as one bounded experiment. Continue when a researcher can use the static workbench with a community-style package and run the same scientific recipe through the optional service. That demonstration tests the two architectural choices that would be most expensive to reverse later.

