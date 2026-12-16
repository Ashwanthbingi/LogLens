# API

All routes are under `/api`. JSON responses use the schemas exported by `@loglens/contracts`. Safe errors have the shape:

```json
{
  "error": {
    "code": "BATCH_NOT_FOUND",
    "message": "Batch was not found.",
    "requestId": "request-id",
    "details": []
  }
}
```

Unexpected server failures return the fixed message `Unexpected server error`; request IDs are also returned in `X-Request-Id`. Internal errors are logged server-side and are not returned to clients.

## Health

| Method and path   | Success                                                                                                                                                                           |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/health` | `200` with `{ "status":"ok", "mongo":"up", "redis":"up" }` when both checks pass; otherwise `503` with `"status":"degraded"` and the actual per-dependency `"up"`/`"down"` values |

## Batches

| Method and path                    | Purpose                                            |
| ---------------------------------- | -------------------------------------------------- |
| `POST /api/batches`                | Upload and enqueue a log file                      |
| `GET /api/batches`                 | List up to 50 recent batches                       |
| `GET /api/batches/:batchId`        | Read batch status, stats, and diagnostics          |
| `GET /api/batches/:batchId/events` | Read a filtered event page                         |
| `GET /api/batches/:batchId/groups` | Read deterministic error groups                    |
| `GET /api/batches/:batchId/graph`  | Read the bounded correlation graph                 |
| `DELETE /api/batches/:batchId`     | Delete the batch and associated persisted analysis |

`POST /api/batches` accepts `multipart/form-data` with a required `file`, required `parserType` (`jsonl` or `plaintext`), and optional `deploymentMarkers` JSON. A new accepted batch returns `202` with `duplicate: false`; content already uploaded returns `200` with its existing batch ID and `duplicate: true`.

Uploads are limited to 5 MiB, one file, and 20 upload requests per minute per client. JSONL accepts `.jsonl` or `.ndjson`; plaintext accepts `.log` or `.txt`. JSONL content must begin with a non-empty JSON object record. Plaintext requires a header shaped like:

```text
2026-12-15T10:03:12.100Z ERROR [payment-service] PaymentRepository - Database connection refused
```

Deployment markers are an array of objects with `service`, `version`, `deployedAt` (ISO datetime), and optional `note`. Responses use safe validation errors for missing files/metadata, unsupported parsers or file types, malformed metadata, invalid content, and oversized uploads.

The events endpoint accepts `cursor`, `limit` (1–100), `level`, `service`, and `groupId`. The cursor is an opaque-to-clients source record index returned as `nextCursor`; omit it to start at the first page. `limit` defaults to 50.

Batch statuses are `queued`, `parsing`, `correlating`, `completed`, `partial`, and `failed`. A batch can be `partial` when some records are malformed; diagnostics are bounded.

## Incidents and investigations

| Method and path                                  | Purpose                                                      |
| ------------------------------------------------ | ------------------------------------------------------------ |
| `POST /api/incidents`                            | Create an incident from a batch and one or more error groups |
| `GET /api/incidents/:incidentId`                 | Read incident details and status                             |
| `PATCH /api/incidents/:incidentId/status`        | Set status to `open`, `triaged`, or `resolved`               |
| `POST /api/incidents/:incidentId/investigations` | Queue an investigation; optional body `targetGroupIds`       |
| `GET /api/incidents/:incidentId/investigations`  | List investigation history                                   |
| `GET /api/investigations/:investigationId`       | Read run status, saved snapshot, hypotheses, and checks      |

Investigation statuses are `queued`, `running`, `completed`, and `failed`. A provider failure affects that investigation run, not the saved batch analysis.
