import { Worker } from 'bullmq';
import type { AppLogger } from '../app.js';
import { processBatchJob } from '../application/batches/processBatch.js';
import type {
  AnalysisRepositoryPort,
  BatchRepository,
  BatchQueuePayload,
  LogEventRepository,
} from '../application/batches/batchPorts.js';
import { BATCH_QUEUE_NAME } from './batchQueue.js';
import { createRedisClient } from './redis.js';

export function createBatchWorker(
  redisUrl: string,
  repository: BatchRepository,
  eventRepository: LogEventRepository,
  analysisRepository: AnalysisRepositoryPort,
  logger: AppLogger,
): Worker<BatchQueuePayload> {
  const worker = new Worker<BatchQueuePayload>(
    BATCH_QUEUE_NAME,
    (job) => processBatchJob(job.data, repository, eventRepository, analysisRepository),
    { connection: createRedisClient(redisUrl) },
  );

  worker.on('failed', (job, error) => {
    logger.error({ err: error, batchId: job?.data.batchId }, 'Batch worker job failed');
    if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
      void repository
        .transitionStatus(job.data.batchId, 'parsing', 'failed', 'BATCH_PROCESSING_FAILED')
        .catch((transitionError: unknown) => {
          logger.error({ err: transitionError, batchId: job.data.batchId }, 'Unable to persist terminal batch failure');
        });
      void repository
        .transitionStatus(job.data.batchId, 'correlating', 'failed', 'BATCH_PROCESSING_FAILED')
        .catch((transitionError: unknown) => {
          logger.error(
            { err: transitionError, batchId: job.data.batchId },
            'Unable to persist terminal correlation failure',
          );
        });
    }
  });

  return worker;
}
