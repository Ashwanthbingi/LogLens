# Known limitations

LogLens is a local evaluation workflow, not a production observability service.

- **Authentication and isolation:** authentication, authorization, tenant isolation, and production deployment hardening are not implemented. Do not expose the app to an untrusted network.
- **Redaction:** secret and personal-data redaction is best-effort; it can miss sensitive values or redact benign text. Use synthetic or scrubbed inputs and inspect the resulting handling.
- **Provider verification:** the optional OpenAI-compatible adapter is implemented but has not been live-tested. Only safe mocked-transport tests and the deterministic mock provider are exercised; live use requires an approved key and explicit approval to transfer the saved snapshot externally.
- **Local infrastructure:** full processing requires MongoDB and Redis. The health endpoint reports their real status; a page loading through Vite does not establish backend health.
- **Duplicate metadata:** SHA-256 deduplication is based on original file bytes, not upload metadata. Re-uploading identical bytes reuses the first batch and its deployment markers.
- **Queue payloads:** pending/retryable BullMQ jobs may contain uploaded bytes encoded as base64 in Redis. Completed jobs are removed and failed-job retention is bounded, but the Redis volume remains sensitive.
- **Deletion consistency:** batch deletion spans MongoDB collections without a transaction; a storage failure can leave partial records requiring operator cleanup.
- **Parser scope:** JSONL and the documented timestamped plaintext format are supported; arbitrary vendor formats are not. Plaintext continuation handling and Java-style stack frames follow the documented format only.
- **Correlation:** graph relationships are deterministic associations with explicit reasons, not proof of root cause. Temporal proximity is never a causal claim, and graph/evidence selection is bounded.
- **AI uncertainty:** hypotheses can be incomplete or wrong. They remain unconfirmed, use qualitative evidence strength, and must be reviewed against cited events and unknowns.
- **Queue delivery:** workers use at-least-once delivery with idempotent persistence and investigation checkpoints. A provider request can be repeated if a worker fails after the external call but before its result is persisted.
- **Export and scale:** event browsing is paginated and bounded; there is no bulk export or real-time log tailing.
- **Bundle size:** production client builds emit a chunk-size advisory because the graph-rendering dependency is included in the main bundle.

See [Security and privacy](SECURITY_AND_PRIVACY.md) for handling guidance and [AI workflow](AI_WORKFLOW.md) for provider boundaries.
