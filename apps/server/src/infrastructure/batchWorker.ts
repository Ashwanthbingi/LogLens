import { Worker } from 'bullmq';
import type { AppLogger } from '../app.js';
import { processBatchJob } from '../application/batches/processBatch.js';
import type { BatchRepository, BatchQueuePayload } from '../application/batches/batchPorts.js';
import { BATCH_QUEUE_NAME } from './batchQueue.js';
import { createRedisClient } from './redis.js';

export function createBatchWorker(
  redisUrl: string,
  repository: BatchRepository,
  logger: AppLogger,
): Worker<BatchQueuePayload> {
  const worker = new Worker<BatchQueuePayload>(
    BATCH_QUEUE_NAME,
    (job) => processBatchJob(job.data, repository),
    { connection: createRedisClient(redisUrl) },
  );

  worker.on('failed', (job, error) => {
    logger.error({ err: error, batchId: job?.data.batchId }, 'Batch worker job failed');
  });

  return worker;
}
