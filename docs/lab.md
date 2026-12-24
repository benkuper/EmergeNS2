# Private lab preview

Build the root static site first. With Docker Compose v2, provide POSTGRES_PASSWORD as a random URL-safe string and LAB_USERS as a JSON object mapping distinct random bearer tokens (at least 24 characters) to stable user IDs. Keep both out of version control.

```sh
pnpm build
docker compose up --build -d
```

Open http://127.0.0.1:8080/workbench/ on the lab host. Terminate HTTPS at the lab boundary before granting remote access. For a server simulation, choose **Lab server** in Run settings, enter your token and click **Run**. Closing a tab preserves the job ID and event cursor in IndexedDB. Reconnect with the same identity. Delete lab copy removes retained outputs, while Detach forgets the local link. The last received local result remains in browser storage.

Without containers set DATABASE_URL to a dedicated PostgreSQL database and start `cargo run -p api` and `cargo run -p runner` separately. The API binds to 127.0.0.1:7300. Proxy /api/ on the same origin and serve deployment.json with apiBase set to /api/v1. The default static build never probes the API.

## Local development

Run `pnpm dev --server` from the repository root. The first launch downloads PostgreSQL for your platform and initializes a database in `.tools/dev-lab/`. It starts the database on `127.0.0.1:55432`, the Rust API on `127.0.0.1:7300`, the job runner, and Vite. Press Ctrl+C to stop the services. The database is reused on the next launch.

Open the loopback Vite URL and go to the workbench. Click **Run** to simulate or **Analyze** in Studies. The development proxy authenticates local Lab requests with a fresh token for the same local identity at each launch. Retained jobs remain accessible after a restart. Automatic runs keep routine simulations on the device and use the Lab for supported simulations above one million steps when the output fits local limits. **This device** runs simulations in the browser.

For a custom development setup, supply `DATABASE_URL` to use an existing database or `LAB_USERS` to provide your own token map. When you set `LAB_USERS`, use the private Lab controls to enter a token from that map.

The dev launcher enables queued solver jobs when Z3 and msolve are ready. On Windows x64, the first launch downloads checksum-verified native executables and an embedded Python runtime into `.tools/dev-lab/`. It reuses that cache on later launches. On Linux and macOS, it uses Python 3 and solvers on `PATH`. APT-based Linux systems can also download missing solver packages into `.tools/dev-lab/solvers/` without administrator access. If setup fails, the terminal shows the reason and the regular Lab runs and studies still start. The [Compose solver profile](#queued-native-solver-jobs) is available for private Lab deployments.

## Job protocol

All operations except capabilities require Authorization with a Bearer token. POST a RunSpec or an array of up to four RunSpecs to /api/v1/jobs with an Idempotency-Key. GET /api/v1/jobs/{id} to poll, or append /events for SSE with Last-Event-ID. Use `?after=N` for clients without header support. The header takes precedence and both cursors are exclusive. A stream closes immediately once the client has read the terminal event. GET /result for the manifest with samples, /chunks/samples for its little-endian f64 time column followed by each series. The status includes the SHA-256 checksum. POST /cancel or DELETE a terminal job by ID. For a batch the result is an ordered array of manifests and the chunk concatenates their samples in that order. Resource limits apply to the sum. All members must finish before publication. Every read enforces ownership and retention.

The preview stores private artifacts in PostgreSQL. Jobs expire after 24 hours. Limits are two active and 32 retained jobs per owner, one million sample cells, 120 seconds per attempt and three attempts. A lease expires after 30 seconds. Cancellation prevents publication immediately, and the worker observes it between batches. Run `cargo test -p api -- --ignored` only with a disposable database and no live runners.

## Durable research studies

The API advertises study kinds in `GET /api/v1/capabilities`. Submit a single JSON object with `spec` set to a RunSpec and `request` set to a research recipe. For example, combine `fixtures/decay.json` with an escape request using Node.

```sh
node --input-type=module -e 'import {readFileSync} from "node:fs"; const spec=JSON.parse(readFileSync("fixtures/decay.json","utf8")); console.log(JSON.stringify({spec,request:{kind:"escape",level:1,trials:256,bins:10}}))' > escape-job.json
curl --fail-with-body http://127.0.0.1:8080/api/v1/jobs \
  -H "Authorization: Bearer $LAB_TEST_TOKEN" -H "Idempotency-Key: escape-decay-1" \
  -H "Content-Type: application/json" --data-binary @escape-job.json
```

The escape worker runs up to 2,048 trials in bounded groups. It uses global trial indices for seeds and saves cumulative histograms and censor counts. GET the job after a disconnect for its latest `partial` counts. Resume SSE with the last acknowledged event ID to replay intermediate counts. The `attempt` increments when a lease is reclaimed, and the histogram restarts from that attempt's first trial. Use counts from the active attempt.

The same job protocol accepts `path`, `steady` and `cores` with the parameters and model limits in [Analysis](analysis.md). A path job accepts a scalar endpoint for one species or a vector for a coupled path. Escape jobs disallow equilibrium stopping and enforce server work limits. Results include the recipe, numerical evidence, engine, provider and digest. Download the exact result bytes at `/chunks/evidence` and verify their SHA-256 using the job status. Study submissions use the same ownership, retries, cancellation and retention as runs. **Analyze** uses the connected local Lab where applicable, with a browser fallback. On private deployments, **Private lab tools** lets you review and submit a durable study with your token. The browser checks the evidence checksum before showing results or offering the original file.

## Queued native solver jobs

Enable the optional Z3 and msolve worker in the Linux Compose deployment.

```sh
docker compose -f compose.yaml -f compose.solvers.yaml up --build -d
```

Look for `nativeSolvers` in the capabilities response. Wrap any [operator solver recipe](analysis.md#native-solver-profile) in a JSON object under the `solver` key, then submit it with the same authorization and idempotency key as a simulation. Use exact decimal strings for concentrations, source and sink values, and rate constants that need more precision than double-precision JSON numbers.

```sh
node --input-type=module -e 'import {readFileSync} from "node:fs"; console.log(JSON.stringify({solver:JSON.parse(readFileSync("fixtures/discover-request.json","utf8"))}))' > solver-job.json
curl --fail-with-body http://127.0.0.1:8080/api/v1/jobs \
  -H "Authorization: Bearer $LAB_TEST_TOKEN" -H "Idempotency-Key: pac-example-1" \
  -H "Content-Type: application/json" --data-binary @solver-job.json
```

The runner sends the recipe through a Unix socket to a separate container with no network. The solver container receives no lab token or database connection string. It has a read-only root filesystem, a temporary working directory, process and memory limits, and a per-request deadline. Each result includes the solver's bounded answer, package versions and the submitted recipe. Download the original bytes at `/chunks/evidence` to verify the job checksum. A job may complete with an `unknown` or `unsupported` answer. A transport failure leaves the job failed with an actionable reason. Cancellation immediately prevents publication. A solver already working can run to its bounded deadline.

**Analyze** uses msolve for supported steady-state searches and Z3 for supported core discovery when the local Lab advertises them. The workbench also computes numerical details for a successful native search. Private Lab tools offer the same searches as reviewed jobs. Use the API or offline command when you need to supply decimal strings with more precision than the editor.

## Provider comparison

With a disposable lab, set `LAB_TEST_URL` to its origin, supply `LAB_TEST_TOKEN`, build the Wasm engine and run `node scripts/check-providers.mjs`. The CI Compose job does this on a clean installation. The script sends a truncated document before submitting a four-run batch twice with the same key. It checks the original input digest, engine version, sample grid, RNG and termination against the native CLI and browser Wasm. It compares all concentrations with tolerance 1e-10 × (1 + |value|), verifies SSA channel order and event times to 1e-10 s, checks every binary sample and the checksum, and deletes the test job. The fixtures cover Euler, environmental noise, direct SSA and unequal-volume diffusion. A second job compares steady-state spectra and eigenmode residuals for a conserved three-species ring across the same providers.

## Failure and recovery drill

Run the ignored API test with a disposable PostgreSQL instance and schema creation privileges. It installs a trigger confined to one batch. In CI the trigger writes the actual sample bytes into a separate PostgreSQL tablespace on a 1 MiB temporary filesystem, forcing SQLSTATE 53100 (disk full) during publication. The local test injects the same error without requiring a mount. The test verifies that no artifact or terminal event leaked, expires the lease and checks that only the replacement attempt publishes. It also checks cursor replay, concurrent retries after expiry, cancellation, deletion, ownership, exhausted retries and the exact binary sample order. The CI mount holds only the test output. A failure of the main database volume can prevent PostgreSQL itself from starting.

During an outage restore database capacity and health first. Compose restarts failed workers automatically. For a manually launched worker, restart `cargo run -p runner` if it exited. Inspect the job with the original identity, use the stored cursor to resume, and compare the chunk digest to the status. Reuse the same submission key and payload during the retention window. Once the job expires the same key creates a new run. A terminal failed job requires an explicit new submission.

## Upgrade or roll back the lab

Drain active jobs if practical and back up the dedicated PostgreSQL database before upgrading. Keep the prior image, static ZIP and environment settings. Stop API and runner together, rebuild the lab from the desired tag, and start both with the matching static build. Startup applies additive changes to the job and event tables. A simulation already stored by the earlier preview can still be read. An older runner cannot execute a study job. Before rollback, finish or cancel queued and running studies and native solver jobs with the current API. Keep the backup when study evidence must remain available. Once the service starts, run the provider comparison with a disposable identity and resume one known job with its original identity.

## Approved statistics

The operator selects a reviewed ABI 1 module as approved.wasm in a dedicated directory and pins its digest in APPROVED_SHA256. Supply an array of numbers on stdin to `runner block`. The interpreter uses fuel and memory limits and no imports. Keep this operation separate from the API. Example with the Compose runner image after building and setting the digest:

```sh
echo '[1,2,6]' | docker run --rm -i --network none --read-only --memory 128m --pids-limit 16 --cpus 1 --cap-drop ALL -e APPROVED_SHA256 -v "$PWD/approved.wasm:/approved.wasm:ro" emergens-runner runner block
```

This profile is intended for a trusted private lab. No public compute or package security review has been performed. Back up the database according to institutional retention policy. No solver accepts uploaded code from a project.
