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

async function startBatchWorker(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config.logLevel);
  let worker: ReturnType<typeof createBatchWorker> | undefined;

  try {
    await connectMongo(config.mongoUrl);
    await ensureBatchIndexes();
    await ensureLogEventIndexes();
    worker = createBatchWorker(
      config.redisUrl,
      new MongoBatchRepository(),
      new MongoLogEventRepository(),
      logger,
    );
    logger.info({}, 'LogLens batch worker started');

    const shutdown = (): void => {
      void (async () => {
        await worker?.close();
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
    await Promise.allSettled([worker?.close(), disconnectMongo()]);
    process.exitCode = 1;
  }
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isDirectExecution) {
  void startBatchWorker();
}
