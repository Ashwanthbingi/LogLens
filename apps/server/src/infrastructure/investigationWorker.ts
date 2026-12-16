import { Worker } from 'bullmq';
import type { AppLogger } from '../app.js';
import type { AnalysisRepositoryPort, BatchRepository, LogEventRepository } from '../application/batches/batchPorts.js';
import type {
  InvestigationQueuePayload,
  IncidentRepositoryPort,
} from '../application/investigation/investigationPorts.js';
import { processInvestigationJob } from '../application/investigation/processInvestigation.js';
import type { InvestigationProvider } from '../providers/investigationProvider.js';
import { ProviderRequestError } from '../providers/investigationProvider.js';
import { createRedisClient } from './redis.js';
import { INVESTIGATION_QUEUE_NAME } from './investigationQueue.js';

export function createInvestigationWorker(
  redisUrl: string,
  dependencies: {
    incidents: IncidentRepositoryPort;
    batches: BatchRepository;
    events: LogEventRepository;
    analysis: AnalysisRepositoryPort;
    provider: InvestigationProvider;
  },
  logger: AppLogger,
): Worker<InvestigationQueuePayload> {
  const worker = new Worker<InvestigationQueuePayload>(
    INVESTIGATION_QUEUE_NAME,
    (job) => processInvestigationJob(job.data, dependencies),
    { connection: createRedisClient(redisUrl) },
  );
  worker.on('failed', (job, error) => {
    if (!job || job.attemptsMade < (job.opts.attempts ?? 1)) return;
    const errorCode = error instanceof ProviderRequestError ? error.code : 'INVESTIGATION_FAILED';
    logger.error(
      { err: error, investigationId: job.data.investigationId, errorCode },
      'Investigation job exhausted retries',
    );
    void dependencies.incidents.failRun(job.data.investigationId, errorCode).catch((failure: unknown) => {
      logger.error(
        { err: failure, investigationId: job.data.investigationId },
        'Unable to persist investigation failure',
      );
    });
  });
  return worker;
}
