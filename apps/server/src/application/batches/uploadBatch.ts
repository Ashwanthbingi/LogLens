import {
  BatchUploadResponseSchema,
  type BatchUploadResponse,
  type DeploymentMarker,
  type ParserType,
} from '@loglens/contracts';
import type { AppLogger } from '../../app.js';
import { AppError } from '../../domain/appError.js';
import { sha256 } from '../../domain/contentHash.js';
import type { NewBatchRecord } from '../../domain/batch.js';
import { sanitizeDeploymentMarkers } from '../../normalization/normalize.js';
import type { BatchQueuePort, BatchRepository } from './batchPorts.js';

export interface UploadBatchInput {
  content: Buffer;
  parserType: ParserType;
  deploymentMarkers: DeploymentMarker[];
}

export interface BatchUploadService {
  upload(input: UploadBatchInput): Promise<BatchUploadResponse>;
}

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}

export function createBatchUploadService(dependencies: {
  repository: BatchRepository;
  queue: BatchQueuePort;
  logger: AppLogger;
}): BatchUploadService {
  return {
    async upload(input): Promise<BatchUploadResponse> {
      const contentHash = sha256(input.content);
      const sanitizedMarkers = sanitizeDeploymentMarkers(input.deploymentMarkers);
      const newBatch: NewBatchRecord = {
        contentHash,
        parserType: input.parserType,
        status: 'queued',
        byteLength: input.content.length,
        deploymentMarkers: sanitizedMarkers.markers,
        deploymentMarkerRedactedFields: sanitizedMarkers.redactedFields,
        stats: {
          totalLines: 0,
          acceptedEvents: 0,
          malformedRecords: 0,
          errorGroups: 0,
          redactedFields: 0,
          deploymentMarkerCount: sanitizedMarkers.markers.length,
        },
        diagnostics: [],
      };

      let batch;
      try {
        batch = await dependencies.repository.create(newBatch);
      } catch (error) {
        if (!isDuplicateKeyError(error)) {
          throw error;
        }
        const existing = await dependencies.repository.findByContentHash(contentHash);
        if (!existing) {
          throw error;
        }
        return BatchUploadResponseSchema.parse({
          batchId: existing.batchId,
          status: existing.status,
          duplicate: true,
        });
      }

      try {
        await dependencies.queue.enqueue({
          batchId: batch.batchId,
          contentBase64: input.content.toString('base64'),
        });
      } catch (error) {
        dependencies.logger.error({ err: error, batchId: batch.batchId }, 'Failed to enqueue batch');
        try {
          const transitioned = await dependencies.repository.transitionStatus(
            batch.batchId,
            'queued',
            'failed',
            'QUEUE_UNAVAILABLE',
          );
          if (!transitioned) {
            dependencies.logger.error(
              { batchId: batch.batchId },
              'Unable to transition queued batch after enqueue failure',
            );
          }
        } catch (transitionError) {
          dependencies.logger.error(
            { err: transitionError, batchId: batch.batchId },
            'Failed to persist batch queue failure',
          );
        }
        throw new AppError(503, 'QUEUE_UNAVAILABLE', 'Batch queue is temporarily unavailable.');
      }

      return BatchUploadResponseSchema.parse({
        batchId: batch.batchId,
        status: 'queued',
        duplicate: false,
      });
    },
  };
}
