# Private lab preview

Build the root static site first. With Docker Compose v2, provide POSTGRES_PASSWORD as a random URL-safe string and LAB_USERS as a JSON object mapping distinct random bearer tokens (at least 24 characters) to stable user IDs. Keep both out of version control.

```sh
pnpm build
docker compose up --build -d
```

Open http://127.0.0.1:8080/workbench/ on the lab host. Terminate HTTPS at the lab boundary before granting remote access. Use Lab server, inspect the payload, enter a token and submit. Closing a tab preserves the job ID and event cursor in IndexedDB. Reconnect with the same identity. Delete lab copy removes retained outputs, while Detach forgets the local link. The last received local result remains in browser storage.

Without containers set DATABASE_URL to a dedicated PostgreSQL database and start `cargo run -p api` and `cargo run -p runner` separately. The API binds to 127.0.0.1:7300. Proxy /api/ on the same origin and serve deployment.json with apiBase set to /api/v1. The default static build never probes the API.

## Job protocol

All operations except capabilities require Authorization with a Bearer token. POST a RunSpec or an array of up to four RunSpecs to /api/v1/jobs with an Idempotency-Key. GET /api/v1/jobs/{id} to poll, or append /events for SSE with Last-Event-ID. Use `?after=N` for clients without header support. The header takes precedence and both cursors are exclusive. A stream closes immediately once the client has read the terminal event. GET /result for the manifest with samples, /chunks/samples for its little-endian f64 time column followed by each series. The status includes the SHA-256 checksum. POST /cancel or DELETE a terminal job by ID. For a batch the result is an ordered array of manifests and the chunk concatenates their samples in that order. Resource limits apply to the sum. All members must finish before publication. Every read enforces ownership and retention.

The preview stores private artifacts in PostgreSQL. Jobs expire after 24 hours. Limits are two active and 32 retained jobs per owner, one million sample cells, 120 seconds per attempt and three attempts. A lease expires after 30 seconds. Cancellation prevents publication immediately, and the worker observes it between batches. Run `cargo test -p api -- --ignored` only with a disposable database and no live runners.

## Provider comparison

With a disposable lab, set `LAB_TEST_URL` to its origin, supply `LAB_TEST_TOKEN`, build the Wasm engine and run `node scripts/check-providers.mjs`. The CI Compose job does this on a clean installation. The script sends a truncated document before submitting a four-run batch twice with the same key. It checks the original input digest, engine version, sample grid, RNG and termination against the native CLI and browser Wasm. It compares all concentrations with tolerance 1e-10 × (1 + |value|), verifies SSA channel order and event times to 1e-10 s, checks every binary sample and the checksum, and deletes the test job. The fixtures cover Euler, environmental noise, direct SSA and unequal-volume diffusion.

## Failure and recovery drill

Run the ignored API test with a disposable PostgreSQL instance and schema creation privileges. It installs a trigger confined to one batch. In CI the trigger writes the actual sample bytes into a separate PostgreSQL tablespace on a 1 MiB temporary filesystem, forcing SQLSTATE 53100 (disk full) during publication. The local test injects the same error without requiring a mount. The test verifies that no artifact or terminal event leaked, expires the lease and checks that only the replacement attempt publishes. It also checks cursor replay, concurrent retries after expiry, cancellation, deletion, ownership, exhausted retries and the exact binary sample order. The CI mount holds only the test output. A failure of the main database volume can prevent PostgreSQL itself from starting.

During an outage restore database capacity and health first. Compose restarts failed workers automatically. For a manually launched worker, restart `cargo run -p runner` if it exited. Inspect the job with the original identity, use the stored cursor to resume, and compare the chunk digest to the status. Reuse the same submission key and payload during the retention window. Once the job expires the same key creates a new run. A terminal failed job requires an explicit new submission.

## Approved statistics

The operator selects a reviewed ABI 1 module as approved.wasm in a dedicated directory and pins its digest in APPROVED_SHA256. Supply an array of numbers on stdin to `runner block`. The interpreter uses fuel and memory limits and no imports. Keep this operation separate from the API. Example with the Compose runner image after building and setting the digest:

```sh
echo '[1,2,6]' | docker run --rm -i --network none --read-only --memory 128m --pids-limit 16 --cpus 1 --cap-drop ALL -e APPROVED_SHA256 -v "$PWD/approved.wasm:/approved.wasm:ro" emergens-runner runner block
```

This profile is intended for a trusted private lab. No public compute or package security review has been performed. Back up the database according to institutional retention policy. No solver accepts uploaded code from a project.
