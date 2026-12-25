# Quantum Studio — bounded synthetic load regression

## Reproduce

From the repository root on Node.js 24 with the locked dependencies installed:

```bash
npm ci --ignore-scripts   # only if dependencies are not already installed
node tests/studio-load.mjs
```

For a raw report, preserve the exit status and save the output:

```bash
set -o pipefail
node tests/studio-load.mjs 2>&1 | tee studio-load-report.log
```

No external load-testing platform or additional package is needed. Exit `0`
means every assertion passed. The script prints JSON measurement lines, app
synthetic diagnostic logs, and a final `result: PASS`. An assertion, unexpected
outbound call, timeout or nonzero exit fails the regression. This is an opt-in
load regression command, not a production deployment benchmark.

## Isolation and workload

- It listens on an ephemeral **127.0.0.1** port only and sends HTTP requests to
  that port. It invokes the actual `api/chat.js` and `api/github.js` handlers,
  with an in-memory Supabase quota/auth/CAS model and synthetic Gemini replies.
  The production-looking origin is just the internal Request URL used to test
  the existing same-origin checks, never an outbound destination.
- The harness replaces global `fetch`, strips provider environment variables,
  sets synthetic keys and rejects any unrecognized outbound request. No real
  model calls, databases, Vercel deployments, provider accounts, repositories,
  file storage, paid services or production stress. No credentials are needed.
- Up to 32 scheduled concurrent requests, 80 per wave maximum; absolute
  loopback request cap 640, synthetic request body cap 1.4 MB, response cap
  1.4 MB and per-request timeout 12 s. Distinct-user workloads mix ordinary
  Studio Build and Ask. Additional waves hold a mock provider for 125 ms,
  send ~75 KB synthetic project contexts, exercise provider fallback,
  intentional unsafe read-only replies, guest and account caps, quota outage,
  malformed/oversized requests, and collaboration CAS/access/payload checks.
  Eight concurrent direct-handler cancellations exercise actual cancellation
  state. Context indexing uses the actual Studio source and bundled parser,
  without executing project code, at four fixture sizes through 300 files and
  8.97 MB.

## Acceptance checks

| Area | Required outcome |
|---|---|
| Distinct-account Build/Ask | All 160 correct, isolated summaries/patches; exactly one provider call and one user quota increment per successful request; no unexpected errors. Normal local p95 under 5 seconds. |
| Held-provider / larger contexts | All 32 held-provider and 16 large-context responses correct; at least 16 observed simultaneous local HTTP requests in held wave; no cross-request results or output-limit error. Request and response caps respected. |
| Fallback / Ask | All 16 injected one-provider failures recover on a second mock attempt with one quota increment; all 12 attempted Ask edits discarded. |
| Abuse | Rotating 40 guest IDs behind one trusted mock IP: exactly 25 allowed, 15 HTTP 429; one guest ID with 12 requests: exactly 5 allowed, 7 HTTP 401. No provider calls after refusal. The hashed IP bucket does not expose the address. |
| Authenticated quota race | With a limit of seven and 24 concurrent requests on one instance, expect seven HTTP 200, 17 HTTP 429, seven durable updates and seven provider calls. |
| Outage and malformed inputs | All 12 quota-outage requests return 503 with zero provider calls; oversized/invalid-auth requests return 413/401 without quota/model invocation. |
| Collaboration | 20 simultaneous attempts to publish the same revision: exactly one confirmation, 19 conflicts; viewers may read but not write, outsiders cannot read. A 56-request same-owner burst respects the 50-write scope limit; forged/protected/oversized inputs are rejected before RPC. Atomicity is modeled by the mock, not proof of actual database concurrency. |
| Cancellation | All eight in-flight direct-handler mock provider calls abort without fallback. |
| Context | Each of seven measured iterations per size contains the selected file, excludes sensitive fixture text, fits the actual 80,000 UTF-8-byte budget; p95 under 5 seconds locally. |
| Stability | No unexpected outward call, no unhandled assertion/error, every response completed within 12-second local safety ceiling. Configured concurrency is bounded; observed upstream concurrency must not exceed the requested worker count. |

The timing thresholds are intentionally generous **local regression guardrails**,
not real-world service-level objectives. Timing variation alone on different
machines is not proof of a defect. Status codes, one-write/CAS and isolation
assertions are the meaningful safety criteria. A separate quota-outage wave must still return 503.

## Same-account contention and database tests

A bounded FIFO now serializes the short quota read and conditional update per
account within one server instance. Up to 31 requests wait for up to five
seconds. At capacity the server returns 429. The database still enforces the
conditional update across instances. Unverifiable quota state still fails
closed. The queue holds neither model work nor response streams.

The 437-request local regression now expects the 24-request quota wave to use
24 reads and seven conditional writes. The original run below documents the
baseline before the change. Results on multiple hosts can differ.

### Disposable PostgreSQL test

Use a non-root account with Node 24, PostgreSQL binaries on PATH (initdb,
pg_ctl and postgres) and the pg package available locally. Run
`npm run test:postgres`. The script creates an isolated directory and
password-protected loopback cluster on an ephemeral port. It checks that
the server data directory matches the fresh cluster, loads the two sharing
migrations and the repository's two role and access suites, then opens 20
independent connections. Ten waves race direct and team publishes for the
same revision. Each must produce exactly one commit, 19 conflicts and an
identical winner on readback. The process stops the temporary database and
removes its directory on completion. It accepts no remote database URL.

This tests actual PostgreSQL locking and permissions with synthetic users.
The hosted Auth, Realtime and PostgREST layers require separate verification.

## Historical local run before queueing

Executed against the completed Phase 16 combined checkout (isolated copy), on
2026-12-25 Pakistan local date. **PASS**. Runtime Node v24.24.0, Linux x64, 9
available CPU workers and 9,967 MiB (approximately 9.73 GiB) of OS-reported memory. These
are environment observations rather than a dedicated host capacity claim.
The mock database waits 3 ms per operation, the typical mock model waits 25 ms,
and the held-provider scenario waits 125 ms. This is not model inference time;
no internet or real provider latency was measured.

437 loopback HTTP requests, eight direct-handler cancellations, 28 measured
context-index operations (plus local warm-ups), zero unrecognized outbound
requests. RPS counts all completed HTTP requests including intentional rejected
ones, so rejected-wave rates must not be compared with real generation capacity.

| Wave | Requests | Configured / observed HTTP concurrency | HTTP statuses | RPS | p50 / p95 / max (ms) | first-body-byte p95 (ms) | RSS sampled peak (MiB) |
|---|---:|---:|---|---:|---:|---:|---:|
| distinct-account-build-and-ask | 32 | 1 / 1 | 32 × 200 | 14.11 | 62.85 / 114.43 / 194.66 | 92.03 | 87.96 |
| distinct-account-build-and-ask | 32 | 4 / 4 | 32 × 200 | 58.20 | 65.24 / 80.11 / 80.84 | 54.52 | 92.78 |
| distinct-account-build-and-ask | 32 | 8 / 8 | 32 × 200 | 62.97 | 112.77 / 189.44 / 189.65 | 161.13 | 100.03 |
| distinct-account-build-and-ask | 32 | 16 / 14 | 32 × 200 | 79.90 | 148.45 / 300.23 / 304.47 | 268.47 | 108.90 |
| distinct-account-build-and-ask | 32 | 32 / 16 | 32 × 200 | 120.35 | 171.49 / 249.28 / 254.17 | 227.30 | 118.90 |
| held-provider-build-concurrency | 32 | 32 / 32 | 32 × 200 | 139.36 | 197.41 / 219.31 / 220.43 | 88.50 | 123.53 |
| large-context-build | 16 | 8 / 8 | 16 × 200 | 106.99 | 66.42 / 77.07 / 77.07 | 46.38 | 132.78 |
| independent-model-fallback | 16 | 8 / 8 | 16 × 200 | 98.98 | 75.56 / 79.09 / 79.09 | 26.86 | 134.90 |
| read-only-must-discard-provider-edit | 12 | 6 / 6 | 12 × 200 | 121.89 | 45.85 / 50.72 / 50.72 | 24.18 | 135.28 |
| rotating-guest-identities-one-trusted-ip | 40 | 16 / 16 | 25 × 200, 15 × 429 | 292.07 | 46.11 / 63.56 / 67.37 | 37.87 | 137.90 |
| one-guest-id-burst | 12 | 12 / 12 | 5 × 200, 7 × 401 | 290.85 | 17.91 / 40.44 / 40.44 | 18.10 | 137.90 |
| same-account-concurrent-quota-cas | 24 | 24 / 24 | 7 × 200, 17 × 503 | 244.86 | 75.74 / 81.92 / 96.69 | 76.54 | 138.78 |
| quota-store-outage-fail-closed | 12 | 12 / 11 | 12 × 503 | 387.69 | 18.06 / 25.68 / 25.68 | 25.48 | 140.28 |
| oversized-and-invalid-requests | 12 | 6 / 2 | 6 × 401, 6 × 413 | 261.16 | 15.58 / 28.59 / 28.59 | 28.58 | 148.03 |
| collaboration-same-revision-publish-race | 20 | 16 / 13 | 1 × 200, 19 × 409 | 215.26 | 68.20 / 85.81 / 89.16 | 85.76 | 150.36 |
| collaboration-viewer-outsider-isolation | 12 | 8 / 8 | 4 × 200, 4 × 403, 4 × 404 | 178.16 | 21.28 / 45.61 / 45.61 | 45.54 | 150.36 |
| collaboration-single-owner-write-cap | 56 | 16 / 16 | 1 × 200, 49 × 409, 6 × 429 | 393.60 | 36.96 / 42.60 / 43.97 | 42.58 | 153.36 |
| collaboration-protected-and-invalid-payloads | 12 | 6 / 6 | 9 × 400, 3 × 413 | 185.91 | 26.42 / 36.77 / 36.77 | 36.75 | 168.86 |

| Context files | Project UTF-8 bytes | p50 / p95 (ms) | Maximum context UTF-8 bytes |
|---:|---:|---:|---:|
| 10 | 8,929 | 1.60 / 2.96 | 10,392 |
| 100 | 394,584 | 17.20 / 80.54 | 78,774 |
| 300 | 1,191,981 | 36.71 / 50.37 | 79,047 |
| 300 | 8,968,784 | 136.13 / 461.81 | 76,917 |

### Results and bottleneck

All correctness and safety assertions passed. The held-provider wave achieved
**32 actual concurrent local HTTP requests and
32 concurrent mock upstream operations**, while
ordinary fast waves could observe less than their configured worker limits.
For example, the ordinary 32-worker wave observed
16 active HTTP requests; we do not equate
configured concurrency with measured concurrency. First-body-byte is the first
HTTP data chunk (often an SSE status), **not** first generated token. Event-loop
delay and sampled RSS/heap (printed in the raw log) include the HTTP client and
mock service; short waves, sampling, GC, and caches affect these observations.
This is not a sustained soak or a memory-leak certification.

The same-account quota burst revealed a scaling bottleneck: **7/24
accepted** against limit 7, 17 fail-closed
503 under contention, 84 quota reads and 84
CAS writes. No overspend or hidden provider calls occurred. An earlier run had
7 accepted, 16 HTTP 429, 1 HTTP 503, 64 reads and 48 writes, showing that status
mix varies with scheduling even though the cap is safe. The current limited CAS
retry loop is sensitive to concentrated same-account contention. A future
approved change could replace the multi-request CAS dance with a narrowly scoped,
atomic durable quota operation in the existing Supabase database, with reviewed
migration, rollback, concurrency and authorization tests, and preservation of
existing guest/user limits. **No migration, quota changes, or paid service were
applied in this work.**

The largest text-project fixture was 8.97 MB/300 files; the context builder
stayed below 80 KB. Context timings are local CPU samples (seven per size, so
nearest-rank p95 is effectively the slowest of the seven), not Android hardware
measurements. All 8 direct-handler provider calls
were cancelled without additional fallback attempts, in 63.43 ms
including request setup and observation. This is not a physical device or
provider-side billing/cancellation measurement.

## Next verification, not executed here

1. For a separately approved low-volume **production smoke only**, use a dedicated
   QA account/project: one ordinary read-only synthetic Ask, one small synthetic
   Build in an isolated local project with no GitHub publication, and check
   actual outcome, elapsed time, deployment state and quota increment. Stop on
   any 429/503, policy issue or unexpected write. Do not run this load harness
   against production or reuse real user data. The current smoke described here
   has **not** been executed.
2. For meaningful service capacity, use a dedicated, authorized staging environment
   with realistic network latency and controlled mock providers, then measure
   serverless concurrency/cold starts, real database transaction locking,
   timeouts, quota contention, browser mobile memory/CPU and longer soak windows.
   Review provider/free-tier limits before any actual provider load; do not
   enable paid services or stress production without separate approval. Existing
   SQL fixtures remain useful but this harness does not run a live Supabase
   database or certify its row-level security/SQL locking throughput.

The recorded numbers are therefore a **bounded synthetic regression baseline**, not
an assertion that production supports 32 users, the reported RPS, a specific token
rate, or any production availability/latency objective.
