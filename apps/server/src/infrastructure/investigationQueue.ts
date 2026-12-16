import { Queue } from 'bullmq';
import type {
  InvestigationQueuePayload,
  InvestigationQueuePort,
} from '../application/investigation/investigationPorts.js';
import { createRedisClient } from './redis.js';

export const INVESTIGATION_QUEUE_NAME = 'loglens-investigations';

export class BullInvestigationQueue implements InvestigationQueuePort {
  private readonly queue: Queue<InvestigationQueuePayload>;

  constructor(redisUrl: string) {
    this.queue = new Queue<InvestigationQueuePayload>(INVESTIGATION_QUEUE_NAME, {
      connection: createRedisClient(redisUrl),
    });
  }

  async enqueue(payload: InvestigationQueuePayload): Promise<void> {
    await this.queue.add('investigate', payload, {
      jobId: payload.investigationId,
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: true,
      removeOnFail: { count: 100 },
    });
  }

  async close(): Promise<void> {
    await this.queue.close();
  }
}
