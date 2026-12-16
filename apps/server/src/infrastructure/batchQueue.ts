import { Queue } from 'bullmq';
import { createRedisClient } from './redis.js';
import type { BatchQueuePayload, BatchQueuePort } from '../application/batches/batchPorts.js';

export const BATCH_QUEUE_NAME = 'loglens-batch-processing';

export class BullBatchQueue implements BatchQueuePort {
  private readonly queue: Queue<BatchQueuePayload>;

  constructor(redisUrl: string, queueName?: string) {
    this.queue = new Queue<BatchQueuePayload>(queueName ?? BATCH_QUEUE_NAME, {
      connection: createRedisClient(redisUrl),
    });
  }

  async enqueue(payload: BatchQueuePayload): Promise<void> {
    await this.queue.add('process-batch', payload, {
      jobId: payload.batchId,
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: true,
      removeOnFail: { age: 24 * 60 * 60, count: 25 },
    });
  }

  async close(): Promise<void> {
    await this.queue.close();
  }
}
