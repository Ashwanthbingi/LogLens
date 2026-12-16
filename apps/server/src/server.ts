import 'dotenv/config';
import type { Server } from 'node:http';
import { buildApp } from './app.js';
import { createBatchUploadService } from './application/batches/uploadBatch.js';
import { checkMongo, connectMongo, disconnectMongo } from './infrastructure/mongo.js';
import { loadConfig } from './infrastructure/config.js';
import { createLogger } from './infrastructure/logger.js';
import { checkRedis, createRedisClient, disconnectRedis } from './infrastructure/redis.js';
import { BullBatchQueue } from './infrastructure/batchQueue.js';
import { ensureBatchIndexes } from './infrastructure/batchModel.js';
import { MongoBatchRepository } from './infrastructure/batchRepository.js';
import { ensureLogEventIndexes } from './infrastructure/logEventModel.js';

async function startServer(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config.logLevel);
  const redis = createRedisClient(config.redisUrl);
  let batchQueue: BullBatchQueue | undefined;
  let server: Server | undefined;

  try {
    await connectMongo(config.mongoUrl);
    await ensureBatchIndexes();
    await ensureLogEventIndexes();
    const repository = new MongoBatchRepository();
    batchQueue = new BullBatchQueue(config.redisUrl);
    const app = buildApp({
      corsOrigin: config.corsOrigin,
      logger,
      healthChecks: {
        mongo: checkMongo,
        redis: () => checkRedis(redis),
      },
      batchUploadService: createBatchUploadService({
        repository,
        queue: batchQueue,
        logger,
      }),
    });

    server = app.listen(config.port, () => {
      logger.info({ port: config.port }, 'LogLens API listening');
    });

    const shutdown = (signal: NodeJS.Signals): void => {
      logger.info({ signal }, 'Shutting down LogLens API');
      server?.close((error) => {
        if (error) {
          logger.error({ err: error }, 'HTTP server shutdown failed');
          process.exitCode = 1;
        }
        const shutdownTasks = [disconnectMongo(), disconnectRedis(redis)];
        if (batchQueue) {
          shutdownTasks.push(batchQueue.close());
        }
        void Promise.all(shutdownTasks).catch((shutdownError: unknown) => {
            logger.error({ err: shutdownError }, 'Dependency shutdown failed');
            process.exitCode = 1;
          });
      });
    };

    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  } catch (error) {
    logger.error({ err: error }, 'LogLens API startup failed');
    if (server) {
      server.close();
    }
    const cleanupTasks = [disconnectMongo(), disconnectRedis(redis)];
    if (batchQueue) {
      cleanupTasks.push(batchQueue.close());
    }
    await Promise.allSettled(cleanupTasks);
    process.exitCode = 1;
  }
}

void startServer();
