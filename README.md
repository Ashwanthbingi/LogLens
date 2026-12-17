# LogLens

LogLens is a local incident-investigation workbench for structured JSONL and timestamped plaintext logs. Deterministic parsing, normalization, error fingerprints, and evidence relationships are the primary analysis. Optional AI produces bounded, cited hypotheses from a saved evidence snapshot; it does not determine the analysis or establish root cause.

**Release state:** The source repository is public and `main` is the default branch. The client runs locally; no hosted production deployment or tagged release is claimed. See the [public repository](https://github.com/Ashwanthbingi/LogLens) and [main branch](https://github.com/Ashwanthbingi/LogLens/tree/main).

The React app includes an **Architecture & Demo** page at `/architecture-demo` with the system flow, deterministic/AI boundaries, guided synthetic walkthrough, and actual screenshots and recording.

## Features and functionality

- Ingest JSONL and timestamped plaintext logs, with bounded validation diagnostics, normalization, and best-effort redaction.
- Deduplicate uploads by content hash and process accepted batches through MongoDB-backed state and Redis/BullMQ workers.
- Group errors with deterministic fingerprints and inspect a bounded evidence graph whose relationships explain observed associations, not proven causes.
- Create and track incidents, then investigate them using an immutable, size- and event-bounded snapshot with supporting and counter-evidence.
- Review mock-provider hypotheses with validated citations to saved events. An optional OpenAI adapter is available; AI is not the source of deterministic analysis or a root-cause verdict.

## Technology stack

- **Client:** React, TypeScript, Vite, React Router, and React Flow (`@xyflow/react`).
- **API and workers:** Node.js, TypeScript, Express, Mongoose/MongoDB, Redis with BullMQ, and Pino.
- **Shared validation:** Zod contracts in `packages/contracts`, used across client, API, and workers.
- **Verification and local services:** Vitest, Supertest, Playwright, ESLint, Prettier, and Docker Compose.
- **Optional AI:** Mock provider by default; environment-configured OpenAI adapter when explicitly enabled.

## Top-level repository layout

| Path                  | Contents                                                       |
| --------------------- | -------------------------------------------------------------- |
| `apps/client/`        | React dashboard, API client, styles, and synthetic demo data   |
| `apps/server/`        | Express API, deterministic analysis, repositories, and workers |
| `packages/contracts/` | Shared Zod schemas and TypeScript contracts                    |
| `e2e/`                | Playwright end-to-end workflow                                 |
| `docs/`               | API, architecture, safety, usage records, and demo artifacts   |
| `samples/`            | Synthetic sample guidance                                      |
| `docker-compose.yml`  | Local MongoDB and Redis services                               |

## API endpoints

All routes are under `/api`; JSON request and response contracts are shared and validated.

| Method        | Endpoint                                    | Purpose                                                 |
| ------------- | ------------------------------------------- | ------------------------------------------------------- |
| `GET`         | `/api/health`                               | MongoDB and Redis health                                |
| `POST`, `GET` | `/api/batches`                              | Upload a log batch; list recent batches                 |
| `GET`         | `/api/batches/:batchId`                     | Read batch status, stats, and diagnostics               |
| `GET`         | `/api/batches/:batchId/events`              | Read a filtered event page                              |
| `GET`         | `/api/batches/:batchId/groups`              | Read deterministic error groups                         |
| `GET`         | `/api/batches/:batchId/graph`               | Read the bounded correlation graph                      |
| `DELETE`      | `/api/batches/:batchId`                     | Delete a batch and persisted analysis                   |
| `POST`        | `/api/incidents`                            | Create an incident from error groups                    |
| `GET`         | `/api/incidents/:incidentId`                | Read incident details and status                        |
| `PATCH`       | `/api/incidents/:incidentId/status`         | Update incident status                                  |
| `POST`, `GET` | `/api/incidents/:incidentId/investigations` | Queue an investigation; list its history                |
| `GET`         | `/api/investigations/:investigationId`      | Read run status, saved snapshot, hypotheses, and checks |

See the [API reference](docs/API.md) for payloads, limits, statuses, validation, and response behavior.

## Code0 experience

The three Code0 activities were focused reviews and test-tracing exercises; Code0 did not implement LogLens features or author the changes.

- **Fingerprint normalization review:** Code0 found the named test did not explicitly assert timestamp/UUID normalization. The user added regression assertions for canonicalization and fingerprint stability; no production code changed. `npm run test --workspace=@loglens/server -- src/fingerprinting/fingerprint.test.ts` passed: 1 file, 4 tests (up from 3).
- **Deployment relationship review:** Code0 checked that deployment edges express temporal association, not causation, and reported no finding. No code changed. `npm run test --workspace=@loglens/server -- src/correlation/buildGraph.test.ts` passed: 1 file, 2 tests.
- **Unknown citation trace:** Code0 traced rejection of event references absent from the saved snapshot and reported no finding. No code changed. `npm run test --workspace=@loglens/server -- src/investigation/validateOutput.test.ts` passed: 1 file, 2 tests.

Prompts, decisions, and exact independent test results are recorded in [the Code0 usage log](docs/CODE0_USAGE_LOG.md).

## Architecture

```mermaid
flowchart LR
  Browser["Browser UI<br/>React"] -->|"HTTP /api"| Vite["Vite dev proxy"]
  Vite --> API["Express API"]
  API <-->|"read / write"| Mongo[("MongoDB<br/>source of truth")]
  API -->|"enqueue jobs"| Redis[("Redis / BullMQ")]
  Redis --> Worker["Batch and investigation workers"]
  Worker <-->|"persist events, groups,<br/>graphs, snapshots"| Mongo
  Worker -->|"bounded snapshot only"| Provider["Mock provider<br/>or optional OpenAI"]
  Contracts[["Shared Zod contracts"]] -.-> Browser
  Contracts -.-> API
  Contracts -.-> Worker
```

## Run locally

Requirements: Node.js/npm and Docker Compose.

From the repository root in PowerShell:

```powershell
npm ci
if (-not (Test-Path apps\server\.env)) { Copy-Item .env.example apps\server\.env }
npm run dev:infra
npm run dev
```

`npm run dev:infra` starts MongoDB and Redis. `npm run dev` builds the shared contracts, then starts the API, batch/investigation worker, and Vite client together. Open <http://localhost:5173>. Vite proxies `/api` to the server on port 4000. The API health check is available at <http://localhost:5173/api/health>.

The default `AI_PROVIDER=mock` needs no provider credential. To use the optional OpenAI adapter, set `AI_PROVIDER=openai` and `AI_API_KEY` in `apps/server/.env`; `AI_MODEL` and `AI_TIMEOUT_MS` can be set there as well. Never commit `.env` files or real log data.

Use **Load synthetic demo** in the dashboard to upload the checked-in sample. The demo has synthetic records only. Follow the batch status, then inspect events, error groups, and the evidence graph; select groups to create an incident and start an investigation.

## Synthetic demo screenshots

Captured on 2026-12-16 from the running local app using only `apps/client/public/samples/sample-logs.jsonl`, its synthetic deployment marker, and the default mock provider. The records, services, and investigation output are synthetic; no credentials or real logs are shown.

![Evidence graph built from the synthetic payment and checkout sample, with relationship reasons](docs/screenshots/synthetic-evidence-graph.png)

![Completed mock investigation with bounded evidence snapshot and cited synthetic events](docs/screenshots/synthetic-investigation.png)

Watch the [real-browser synthetic walkthrough](docs/demo-recordings/loglens-synthetic-walkthrough.webm) (16.6 seconds; mock provider, no real logs or credentials).

## Commands

| Command                    | Purpose                                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `npm run dev:infra`        | Start local MongoDB and Redis containers                                                                     |
| `npm run dev`              | Run API, worker, and client in development                                                                   |
| `npm run build`            | Build server and client for production                                                                       |
| `npm run lint`             | Lint the client, server, shared contracts, and Playwright workflow                                           |
| `npm run format:check`     | Check source, configuration, and documentation formatting with Prettier                                      |
| `npm run typecheck`        | Typecheck contracts, server, and client                                                                      |
| `npm test`                 | Run server and client suites, including MongoDB/Redis integration tests                                      |
| `npm run test:integration` | Rerun the isolated MongoDB/Redis upload-deduplication, worker-retry, graph, and identifier integration tests |
| `npm run test:e2e`         | Run the Playwright workflow; starts API, worker, and client, but requires MongoDB and Redis                  |

The server suite and `npm run test:integration` require MongoDB on `localhost:27017` and Redis on `localhost:6379`. The live tests use a unique `loglens_test_*` database and dedicated queue name, not the normal `loglens` database. For isolated service ports, set `LOGLENS_TEST_MONGO_PORT` and `LOGLENS_TEST_REDIS_PORT` before running the integration suite.

For the browser test, install the Playwright browser once with `npx playwright install chromium`. Start MongoDB and Redis first with `npm run dev:infra`; ensure the server's environment points at those services and uses `AI_PROVIDER=mock`. Stop any already-running API/client development processes before `npm run test:e2e`, because Playwright starts its own processes. Point `MONGO_URL` at a disposable database and `REDIS_URL` at an unused Redis logical database: the test writes a synthetic batch, incident, and investigation. The test checks the proxied health response, processed batch, graph rendering and zoom/relationship controls, incident, mock investigation, and a cited event resolving inside the saved snapshot.

Example PowerShell environment for a disposable E2E run (choose a fresh database name and confirm the Redis index is unused):

```powershell
$env:PORT = '4000'
$env:MONGO_URL = 'mongodb://localhost:27017/loglens_e2e_local'
$env:REDIS_URL = 'redis://localhost:6379/14'
$env:AI_PROVIDER = 'mock'
npm run test:e2e
```

## Verification snapshot

Verified locally on 2026-12-16:

| Check                                                                | Result                                                                                 |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `npm ci` in an isolated source copy without `.env` files             | Passed; 445 packages installed, 0 reported vulnerabilities                             |
| `npm run dev:infra` from the isolated copy                           | Passed; healthy MongoDB and Redis Compose services were available                      |
| `npm run test:e2e` with an isolated MongoDB database and Redis DB 14 | Passed; 1 Playwright workflow, including proxied health and cited evidence             |
| `npm run typecheck`                                                  | Passed for contracts, server, and client                                               |
| `npm test`                                                           | Passed: 79 server tests and 3 client tests                                             |
| `npm run build`                                                      | Passed; the client bundle emits a size advisory and a React compiler directive warning |
| `npm run lint`                                                       | Passed for the client, server, shared contracts, and Playwright workflow               |
| `npm run format:check`                                               | Passed for source, configuration, and documentation                                    |
| `npm run test:integration`                                           | Passed: 4 MongoDB/Redis integration tests                                              |
| `git diff --check`                                                   | Passed                                                                                 |

The optional OpenAI provider was not called live; the adapter was tested with mocked fetch responses. The E2E's isolated database and Redis DB were removed after verification.

## Documentation

- [API](docs/API.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Design decisions](docs/DESIGN_DECISIONS.md)
- [AI workflow](docs/AI_WORKFLOW.md)
- [Security and privacy](docs/SECURITY_AND_PRIVACY.md)
- [AI usage log](docs/AI_USAGE_LOG.md)
- [Code0 usage log](docs/CODE0_USAGE_LOG.md)
- [Technical defense, 25 questions, and demo outline](docs/TECHNICAL_DEFENSE.md)
- [Known limitations](docs/KNOWN_LIMITATIONS.md)
- [Synthetic sample notes](samples/README.md)

## Local development notes

The application has no authentication and is intended for trusted local evaluation, not exposure to an untrusted network. Uploaded records are normalized and redacted before event persistence, but redaction is best-effort. Review [Security and privacy](docs/SECURITY_AND_PRIVACY.md) and [AI workflow](docs/AI_WORKFLOW.md) before sending any log evidence to an external provider.
