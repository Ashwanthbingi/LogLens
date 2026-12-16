# Synthetic samples

All checked-in sample records are fabricated for local evaluation; they are not production or personal data.

| Fixture                                        | Format                | Demonstrates                                                                                                                                                                                                                                              |
| ---------------------------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/client/public/samples/sample-logs.jsonl` | JSONL                 | Payment and checkout services, repeated `ConnectionRefusedError` events, a shared trace, a pre-existing baseline error, and recovery context. The dashboard's **Load synthetic demo** button uploads this fixture and adds a synthetic deployment marker. |
| `apps/client/public/samples/sample-logs.txt`   | Timestamped plaintext | Required timestamp/level/bracketed-service/logger header, multiline Java stack traces, a second service, and recovery context.                                                                                                                            |

Expected JSONL workflow: repeated payment database errors group deterministically; the shared trace and deployment timing can produce explainable graph relationships; the earlier same-service error supplies counter-evidence. Relationships are associations, not proof of causation. The mock investigation should cite only event IDs present in its saved evidence snapshot.

Run `npm run test:e2e` to exercise the JSONL fixture through upload, processing, graph selection, incident creation, mock investigation, and evidence-reference rendering. See [API documentation](../docs/API.md) for supported formats and [Known limitations](../docs/KNOWN_LIMITATIONS.md) for parser scope.
