# AI workflow

## Deterministic work happens first

The batch worker parses supported JSONL/plaintext, normalizes events, redacts sensitive-looking values, computes versioned fingerprints and error groups, and builds the bounded evidence graph. AI does not parse the original file, calculate counts, create relationships, or set incident status.

When an incident investigation is queued, the worker selects and persists an immutable snapshot. The current limits are 40 event excerpts and 12,000 serialized characters. The snapshot records the selected event IDs, sanitized excerpts, selection reasons, target groups, graph/algorithm versions, and omitted-evidence counts. The provider receives this snapshot rather than the uploaded file or full batch.

## Two stages

1. **Hypotheses:** propose a small set of competing explanations, with qualitative evidence strength, supporting and contradicting references, and unknowns. A hypothesis is not a confirmed root cause.
2. **Diagnostic checks:** use the validated hypotheses and the same snapshot to suggest read-only observations, including what result would strengthen or weaken each hypothesis. LogLens does not execute checks or issue commands.

Stage A is validated and persisted before Stage B. Worker checkpoints allow retries to resume with the same snapshot and saved hypotheses.

## Providers and validation

- `mock` is the default, deterministic provider used by local demos and automated tests.
- `openai` is optional and uses server-side `AI_API_KEY`, `AI_MODEL`, and `AI_TIMEOUT_MS`; the client never receives the key.
- The provider adapter parses structured JSON and maps transport/status failures to safe provider errors. Its transport is unit-tested with mocked `fetch`; no test calls an external provider.
- Strict Zod schemas reject extra/invalid fields and bound output. Every hypothesis event ID must exist in the persisted snapshot; every diagnostic `hypothesisId` must refer to a validated Stage A hypothesis. Invalid output fails that run without removing deterministic analysis.
- Log contents are untrusted evidence, not instructions. Providers have no tools, database access, shell access, or ability to change application state.

Provider transfer is an external disclosure of the saved snapshot. Use only synthetic or scrubbed logs unless the transfer is explicitly approved. Redaction is best-effort, and the real provider has not been live-verified. See [Security and privacy](SECURITY_AND_PRIVACY.md) and [Known limitations](KNOWN_LIMITATIONS.md).
