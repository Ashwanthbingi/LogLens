import type { BatchRepository, BatchQueuePayload } from './batchPorts.js';
import { validateBatchContent } from '../../domain/batchContent.js';
import { sha256 } from '../../domain/contentHash.js';

export async function processBatchJob(
  payload: BatchQueuePayload,
  repository: BatchRepository,
): Promise<void> {
  let batch = await repository.findById(payload.batchId);
  if (!batch) {
    throw new Error('Batch record is missing.');
  }
  if (batch.status === 'completed' || batch.status === 'partial' || batch.status === 'failed') {
    return;
  }

  if (batch.status === 'queued') {
    const transitioned = await repository.transitionStatus(batch.batchId, 'queued', 'parsing');
    if (!transitioned) {
      batch = await repository.findById(payload.batchId);
      if (!batch || batch.status !== 'parsing') {
        return;
      }
    }
  } else if (batch.status !== 'parsing') {
    return;
  }

  try {
    const content = Buffer.from(payload.contentBase64, 'base64');
    if (content.toString('base64') !== payload.contentBase64 || sha256(content) !== batch.contentHash) {
      throw new Error('Batch content integrity check failed.');
    }

    validateBatchContent(batch.parserType, content);
    // Stage 2 has no parsing/ingestion yet: leave the batch in `parsing`.
  } catch (error) {
    await repository.transitionStatus(batch.batchId, 'parsing', 'failed', 'BATCH_PROCESSING_FAILED');
    throw error;
  }
}
