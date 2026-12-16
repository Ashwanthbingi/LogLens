# Architecture

LogLens is a TypeScript npm-workspace monorepo:

- `packages/contracts` defines shared Zod schemas and inferred API types.
- `apps/server` contains the Express API, application services, deterministic domain logic, MongoDB repositories, BullMQ queues, and worker entry point.
- `apps/client` is the React/Vite dashboard. Its `/api` requests are proxied to the API during local development.
- MongoDB stores batches, normalized events, deterministic analysis, incidents, and investigation checkpoints. Redis transports BullMQ work.

The API is created by `buildApp(dependencies)`. Its middleware is isolated from environment loading and database/queue connections; server startup loads configuration, initializes dependencies and indexes, then injects services. The worker process independently initializes the same stores and starts batch and investigation consumers.

## Batch flow

1. The upload route enforces file/field limits, extension/parser agreement, and content shape before accepting bytes.
2. The upload service hashes the original file bytes. MongoDB's unique `contentHash` index is the concurrency authority. The first request inserts a `queued` batch and enqueues one job identified by `batchId`; duplicates return the existing batch and do not enqueue another job.
3. If enqueueing fails after insertion, the batch is marked failed with a safe queue error.
4. The worker transitions `queued` to `parsing`, parses records, normalizes timestamps/levels/fields, redacts sensitive-looking values, and upserts sanitized events in bounded chunks using stable event keys.
5. It computes versioned fingerprints and deterministic error groups, then persists a graph capped at 100 nodes and 250 edges. A batch completes only after those stages; malformed input can produce a partial result.

JSONL physical line numbers are retained. Plaintext continuation lines attach to the preceding event; an orphan continuation is malformed. Event source indices and stable keys make retries idempotent. Deployment markers become separate deployment events and are not included in the accepted log-event count.

## Evidence and investigations

Graph relationships have explicit types, scores, reasons, and supporting event IDs. Temporal proximity is labeled as an association and is not proof of cause.

An investigation selects a bounded, immutable snapshot from persisted batch evidence, capped at 40 event excerpts and 12,000 serialized characters. The snapshot retains selection reasons, target and counter-evidence, and graph version. Provider output is validated against strict shared schemas, bounded in size, and checked so citations refer only to event IDs in that snapshot. Diagnostic checks are planning text constrained to read-only observations; the application does not execute them.

Investigation stages are checkpointed so retries can resume without changing the saved evidence snapshot. Provider failures are recorded on that run and do not invalidate deterministic batch analysis.

## Data lifecycle

Uploaded file bytes travel transiently in the batch queue payload and are not persisted as a file by the application. Queue jobs use `batchId` as their ID, remove completed jobs, and retain a bounded set of failed jobs for diagnosis. Parsed event messages are persisted only after redaction; redaction is best-effort, not a guarantee of anonymization.

Deleting a batch removes its persisted events, deterministic analysis, incident records, and batch record. Operators should still treat local MongoDB/Redis volumes and backups as sensitive data stores.
