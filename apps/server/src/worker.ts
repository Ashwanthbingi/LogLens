import 'dotenv/config';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MongoBatchRepository } from './infrastructure/batchRepository.js';
import { ensureBatchIndexes } from './infrastructure/batchModel.js';
import { loadConfig } from './infrastructure/config.js';
import { createLogger } from './infrastructure/logger.js';
import { connectMongo, disconnectMongo } from './infrastructure/mongo.js';
import { createBatchWorker } from './infrastructure/batchWorker.js';
import { ensureLogEventIndexes } from './infrastructure/logEventModel.js';
import { MongoLogEventRepository } from './infrastructure/logEventRepository.js';
import { MongoAnalysisRepository } from './infrastructure/analysisRepository.js';
import { ensureAnalysisIndexes } from './infrastructure/analysisModel.js';
import { ensureInvestigationIndexes } from './infrastructure/investigationModel.js';
import { MongoIncidentRepository } from './infrastructure/investigationRepository.js';
import { createInvestigationWorker } from './infrastructure/investigationWorker.js';
import { createInvestigationProvider } from './providers/investigationProvider.js';

async function startBatchWorker(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config.logLevel);
  let worker: ReturnType<typeof createBatchWorker> | undefined;
  let investigationWorker: ReturnType<typeof createInvestigationWorker> | undefined;

  try {
    await connectMongo(config.mongoUrl);
    await ensureBatchIndexes();
    await ensureLogEventIndexes();
    await ensureAnalysisIndexes();
    await ensureInvestigationIndexes();
    const repository = new MongoBatchRepository();
    const eventRepository = new MongoLogEventRepository();
    const analysisRepository = new MongoAnalysisRepository();
    const incidentRepository = new MongoIncidentRepository();
    worker = createBatchWorker(config.redisUrl, repository, eventRepository, analysisRepository, logger);
    investigationWorker = createInvestigationWorker(
      config.redisUrl,
      {
        incidents: incidentRepository,
        batches: repository,
        events: eventRepository,
        analysis: analysisRepository,
        provider: createInvestigationProvider(config),
      },
      logger,
    );
    logger.info({}, 'LogLens batch and investigation workers started');

    const shutdown = (): void => {
      void (async () => {
        await worker?.close();
        await investigationWorker?.close();
        await disconnectMongo();
      })().catch((error: unknown) => {
        logger.error({ err: error }, 'Batch worker shutdown failed');
        process.exitCode = 1;
      });
    };

    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  } catch (error) {
    logger.error({ err: error }, 'LogLens batch worker startup failed');
    await Promise.allSettled([worker?.close(), investigationWorker?.close(), disconnectMongo()]);
    process.exitCode = 1;
  }
}

const isDirectExecution =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isDirectExecution) {
  void startBatchWorker();
}
