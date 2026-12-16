# Technical defense and evaluation

## 25 technical questions

### 1. What problem does LogLens solve?

It turns supported log batches into normalized events, deterministic error groups, explainable evidence relationships, incidents, and bounded AI-assisted investigations.

### 2. Why is the system deterministic-first?

Parsing, redaction, fingerprints, groups, graph construction, and evidence selection are ordinary code with stable inputs and tests. The provider suggests hypotheses; it does not decide the analysis or prove a cause.

### 3. What are the main runtime components?

A React/Vite client calls an Express API. MongoDB stores application records, Redis/BullMQ transports jobs, and worker entry points process batches and investigations. Shared Zod contracts live in `packages/contracts`.

### 4. Why separate API and worker processes?

Request handling stays independent of longer parsing and provider work. Queued jobs can be retried, while workers and the API share repositories and contracts.

### 5. How does upload validation work?

The route validates the required file, parser type, extension, size, metadata, and the first meaningful content line. It uses in-memory upload handling and never treats the supplied filename as a filesystem path.

### 6. How is a duplicate upload detected under concurrency?

The service hashes the original bytes with SHA-256. MongoDB's unique `contentHash` index is the concurrency authority; a duplicate returns the existing batch and is not enqueued again.

### 7. How is queue delivery made idempotent?

The batch ID is the BullMQ job ID. Stable event keys and event upserts make retry delivery safe; analysis records are replaced by batch, and status changes use expected prior states.

### 8. What happens when a queue is unavailable?

A newly inserted batch or investigation is marked failed with a safe queue error and the API returns a service-unavailable response. It does not report a successful enqueue.

### 9. How are JSONL records parsed?

Physical lines are processed independently, blank lines still count toward source positions, and invalid JSON or non-object records become bounded diagnostics rather than accepted events.

### 10. How does the plaintext parser handle stack traces?

    It accepts the documented timestamp/level/bracketed-service/logger header, appends indented or `at ` continuation lines to the immediately preceding event, and records line ranges. Orphan continuations are malformed.

### 11. How are timestamps represented?

    Valid ISO timestamps with `Z` or an offset normalize to UTC. Missing and invalid timestamps are explicit statuses with a null time; the code never substitutes the current time.

### 12. Where does redaction occur?

    Message, exception text, and stack lines are redacted during normalization before event persistence. The matcher covers common token, credential-assignment, and email patterns, but is explicitly best-effort.

### 13. How are error fingerprints produced?

    Error/FATAL log events are canonicalized using service, exception type, normalized message, and up to two stable stack frames, then SHA-256 hashed with a version label. Volatile timestamps, IDs, IPs, and durations are normalized.

### 14. What makes error groups stable and useful?

    Events with the same versioned fingerprint group together. Counts, valid first/last timestamps, severity, and bounded event samples are derived from persisted events.

### 15. What does the evidence graph claim?

    It records bounded, typed relationships with scores, reasons, and supporting event IDs. Temporal proximity and deployment edges express observed association, not causation.

### 16. Why use MongoDB and Redis?

    MongoDB is the durable source of truth for batches, events, analysis, incidents, and checkpoints. Redis/BullMQ supplies asynchronous job transport and retry behavior rather than being the record of truth.

### 17. How are worker state transitions protected?

    Repository transitions compare the expected current status before updating. A stale or duplicate worker therefore cannot blindly overwrite a later terminal state.

### 18. How is investigation evidence bounded?

    Snapshot selection caps the event count at 40 and serialized size at 12,000 characters, truncates long excerpts, and bounds selected relationships. Selection reasons are persisted with the snapshot.

### 19. Why include counter-evidence?

    The snapshot deliberately includes context that may weaken a target-group explanation, such as prior same-service events. This makes uncertainty visible to the investigator and provider.

### 20. What does the AI provider receive?

    Only the saved, bounded evidence snapshot and (for diagnostic checks) already validated hypotheses. Raw uploaded files are not sent as provider input.

### 21. How are provider responses trusted safely?

    Responses are parsed as unknown data, validated with strict Zod contracts, size-bounded, and checked so every cited event exists in that immutable snapshot. Invalid output fails the investigation safely.

### 22. What do diagnostic checks do?

    They are human-performed, read-only observation plans with “would support” and “would weaken” conditions. The application does not execute them or issue operational commands.

### 23. What happens if AI times out or returns an error?

    The adapter uses a configured timeout and maps transport, authorization, rejection, and invalid-response errors to safe codes. Retryable failures can be retried; deterministic batch analysis remains available.

### 24. What are the largest security and production limitations?

    The app is for trusted local evaluation: authentication and deployment hardening are absent; redaction is not guaranteed anonymization; persistent Mongo/Redis volumes may contain sensitive material. Use only synthetic or scrubbed logs.

### 25. How is the implementation verified?

    Unit/API tests use fakes where possible; integration tests exercise MongoDB/Redis queue, retry, and persistence behavior; Playwright runs the synthetic workflow through upload, graph, incident, and cited mock investigation. Typecheck, lint, formatting, and builds are separate gates.

## Five-minute interview and demo outline

- **0:00–0:40 — Problem and boundary:** Explain deterministic-first analysis and say explicitly that hypotheses are not root-cause findings.
- **0:40–1:20 — Architecture:** Show the in-app Architecture & Demo page, identify API, MongoDB, Redis/BullMQ, workers, shared contracts, and the default mock adapter.
- **1:20–2:10 — Ingest:** Return to the dashboard and load the checked-in synthetic sample. Point out the health indicator and batch lifecycle.
- **2:10–3:00 — Deterministic analysis:** Inspect event normalization, error groups, and the graph. Explain a relationship's evidence/reason and why temporal proximity is not causation.
- **3:00–4:20 — Investigation:** Create an incident and start the mock investigation. Show the immutable snapshot, supporting and contradicting citations, unknowns, and read-only checks.
- **4:20–5:00 — Limits and validation:** State that mock output is not live-provider evidence; note local-only/no-auth and best-effort redaction; summarize unit, integration, and Playwright coverage.

## Evidence-based self-assessment

No external numeric rubric or evaluator score was provided, so this document does not claim a percentage or a 94–96 score.

| Area                              | Evidence                                                                                                                                     | Remaining gap                                                                                                     |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Functional vertical slice         | Synthetic upload through completed cited mock investigation is covered by Playwright and local browser recording.                            | No deployed hosted application; demo is local/browser-recorded.                                                   |
| Deterministic correctness         | Focused parser, normalization, fingerprint, graph, snapshot, and citation-validation tests; MongoDB/Redis integration coverage.              | Production-volume and adversarial log corpora were not evaluated.                                                 |
| AI safety and isolation           | Mock is default; provider request is bounded; schemas and snapshot references are validated; failure is isolated from deterministic results. | Live provider behavior was not verified; no credential or billable request was used.                              |
| Documentation and reproducibility | API/architecture/security/AI workflow/limitations docs, run commands, synthetic fixtures, screenshots, and browser recording.                | Clean-clone evidence is local and does not constitute a hosted deployment review.                                 |
| Production readiness              | Local lint, format, typecheck, unit, integration, E2E, and build gates.                                                                      | Authentication, authorization, operational hardening, observability, and deployment controls remain out of scope. |
