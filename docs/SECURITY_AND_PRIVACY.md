# Security and privacy

LogLens is a single-user local evaluation app with no authentication, authorization, or tenant isolation. Do not expose it to untrusted networks or use it for confidential logs without an appropriate review and approval.

## Input and persistence boundaries

- Uploads are limited server-side to 5 MiB and accepted only for documented file extensions and parser types; content shape is validated rather than trusting MIME metadata.
- JSONL record and physical-line limits bound parser work. Log content is treated as untrusted text and rendered as escaped React text; it is never inserted as HTML.
- The original uploaded file is not stored as a normal MongoDB file. While a batch job is pending or retryable, its BullMQ payload can carry the file bytes as base64 in Redis. Protect and clear Redis volumes accordingly.
- Persisted event messages, exception text, and stack lines are redacted before writes. This is best-effort and must not be treated as anonymization.
- MongoDB stores normalized/redacted events, groups, graphs, incidents, and bounded investigation snapshots. Batch deletion spans collections without a transaction.
- `.env` files and provider credentials must remain local and untracked. The optional provider key is read only by the server.

## AI boundary

The provider sees only the saved bounded evidence snapshot and validated investigation context, not the original file or full database. Log contents are untrusted data; the model has no tools or ability to execute diagnostics. Provider suggestions are read-only plans for a human. Strict schema checks and snapshot event-reference validation are enforced after generation.

Enabling `AI_PROVIDER=openai` transfers that snapshot to the configured external provider. The default mock provider makes no network requests. No live provider call has been made; real-provider use requires an approved key and authorization for the data transfer.

See [AI workflow](AI_WORKFLOW.md) and [Known limitations](KNOWN_LIMITATIONS.md) for operational constraints.
