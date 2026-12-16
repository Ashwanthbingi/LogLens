import type { AnalysisRepositoryPort, BatchRepository, BatchQueuePayload, LogEventRepository } from './batchPorts.js';
import { sha256 } from '../../domain/contentHash.js';
import { parseLogBatch } from '../../parsing/index.js';
import { normalizeDeploymentMarker, normalizeLogRecord } from '../../normalization/normalize.js';
import type { BatchStatus } from '@loglens/contracts';
import { fingerprintEvents, buildErrorGroups } from '../../fingerprinting/fingerprint.js';
import { buildCorrelationGraph } from '../../correlation/buildGraph.js';

export async function processBatchJob(
  payload: BatchQueuePayload,
  repository: BatchRepository,
  eventRepository: LogEventRepository,
  analysisRepository: AnalysisRepositoryPort,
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
    } else {
      batch = { ...batch, status: 'parsing' };
    }
  } else if (batch.status !== 'parsing' && batch.status !== 'correlating') {
    return;
  }

  const content = Buffer.from(payload.contentBase64, 'base64');
  if (content.toString('base64') !== payload.contentBase64 || sha256(content) !== batch.contentHash) {
    throw new Error('Batch content integrity check failed.');
  }

  if (batch.status === 'parsing') {
    const parsed = parseLogBatch(batch.parserType, content);
    const normalizedLogs = parsed.acceptedEvents.map((record) => normalizeLogRecord(batch.batchId, record));
    const normalizedDeployments = batch.deploymentMarkers.map((marker, index) =>
      normalizeDeploymentMarker(batch.batchId, marker, index),
    );
    const events = fingerprintEvents([
      ...normalizedLogs.map(({ event }) => event),
      ...normalizedDeployments.map(({ event }) => event),
    ]);

    await eventRepository.upsertMany(events);

    const stats = {
      totalLines: parsed.totalLines,
      acceptedEvents: normalizedLogs.length,
      malformedRecords: parsed.malformedRecords,
      errorGroups: 0,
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

    if (stats.acceptedEvents === 0) {
      await repository.transitionStatus(batch.batchId, 'parsing', 'failed', 'NO_VALID_EVENTS');
      return;
    }
    const transitioned = await repository.transitionStatus(batch.batchId, 'parsing', 'correlating');
    if (!transitioned) {
      const current = await repository.findById(batch.batchId);
      if (!current || current.status !== 'correlating') return;
    }
  }

  const currentBatch = await repository.findById(batch.batchId);
  if (!currentBatch || currentBatch.status !== 'correlating') return;
  const events = await eventRepository.listForBatch(batch.batchId);
  const errorGroups = buildErrorGroups(events);
  await analysisRepository.replaceGroups(batch.batchId, errorGroups);
  const graph = buildCorrelationGraph(batch.batchId, errorGroups, events);
  await analysisRepository.saveGraph(graph);
  const stats = { ...currentBatch.stats, errorGroups: errorGroups.length };
  const statsSaved = await repository.setProcessingResult(batch.batchId, stats, currentBatch.diagnostics);
  if (!statsSaved) {
    const latest = await repository.findById(batch.batchId);
    if (!latest || latest.status !== 'correlating') return;
    throw new Error('Batch analysis result could not be saved.');
  }
  const finalStatus: BatchStatus = currentBatch.stats.malformedRecords > 0 ? 'partial' : 'completed';
  const transitioned = await repository.transitionStatus(batch.batchId, 'correlating', finalStatus);
  if (!transitioned) {
    const latest = await repository.findById(batch.batchId);
    if (!latest || latest.status !== 'correlating') return;
    throw new Error('Batch status transition failed.');
  }
}
