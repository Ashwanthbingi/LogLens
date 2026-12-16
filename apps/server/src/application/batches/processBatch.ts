import type { BatchRepository, BatchQueuePayload, LogEventRepository } from './batchPorts.js';
import { sha256 } from '../../domain/contentHash.js';
import { parseLogBatch } from '../../parsing/index.js';
import { normalizeDeploymentMarker, normalizeLogRecord } from '../../normalization/normalize.js';
import type { BatchStatus } from '@loglens/contracts';

export async function processBatchJob(
  payload: BatchQueuePayload,
  repository: BatchRepository,
  eventRepository: LogEventRepository,
): Promise<void> {
  let batch = await repository.findById(payload.batchId);
  if (!batch) {
    throw new Error('Batch record is missing.');
  }
  if (batch.status === 'queued') {
    const transitioned = await repository.transitionStatus(batch.batchId, 'queued', 'parsing');
    if (!transitioned) {
      batch = await repository.findById(payload.batchId);
      if (!batch) {
        return;
      }
      if (batch.status === 'queued') {
        throw new Error('Batch status transition failed.');
      }
      if (batch.status !== 'parsing') {
        return;
      }
    }
  } else if (batch.status !== 'parsing') {
    return;
  }

  const content = Buffer.from(payload.contentBase64, 'base64');
  if (content.toString('base64') !== payload.contentBase64 || sha256(content) !== batch.contentHash) {
    throw new Error('Batch content integrity check failed.');
  }

  const parsed = parseLogBatch(batch.parserType, content);
  const normalizedLogs = parsed.acceptedEvents.map((record) => normalizeLogRecord(batch.batchId, record));
  const normalizedDeployments = batch.deploymentMarkers.map((marker, index) =>
    normalizeDeploymentMarker(batch.batchId, marker, index),
  );
  const events = [
    ...normalizedLogs.map(({ event }) => event),
    ...normalizedDeployments.map(({ event }) => event),
  ];

  await eventRepository.upsertMany(events);

  const stats = {
    totalLines: parsed.totalLines,
    acceptedEvents: normalizedLogs.length,
    malformedRecords: parsed.malformedRecords,
    redactedFields:
      batch.deploymentMarkerRedactedFields +
      normalizedLogs.reduce((total, item) => total + item.redactedFields, 0) +
      normalizedDeployments.reduce((total, item) => total + item.redactedFields, 0),
    deploymentMarkerCount: batch.deploymentMarkers.length,
  };
  const saved = await repository.setProcessingResult(batch.batchId, stats, parsed.diagnostics);
  if (!saved) {
    const current = await repository.findById(batch.batchId);
    if (!current || current.status !== 'parsing') {
      return;
    }
    throw new Error('Batch processing result could not be saved.');
  }

  const finalStatus: BatchStatus =
    stats.acceptedEvents === 0 ? 'failed' : stats.malformedRecords > 0 ? 'partial' : 'completed';
  const errorCode = stats.acceptedEvents === 0 ? 'NO_VALID_EVENTS' : undefined;
  const transitioned = await repository.transitionStatus(
    batch.batchId,
    'parsing',
    finalStatus,
    errorCode,
  );
  if (!transitioned) {
    const current = await repository.findById(batch.batchId);
    if (!current || current.status !== 'parsing') {
      return;
    }
    throw new Error('Batch status transition failed.');
  }
}
