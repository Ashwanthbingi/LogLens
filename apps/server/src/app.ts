import cors from 'cors';
import express from 'express';
import type { RequestHandler } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { createErrorHandler } from './api/middleware/errorHandler.js';
import { notFound } from './api/middleware/notFound.js';
import { requestId } from './api/middleware/requestId.js';
import { createBatchesRouter } from './api/routes/batches.routes.js';
import { createHealthRouter, type HealthChecks } from './api/routes/health.routes.js';
import type { BatchUploadService } from './application/batches/uploadBatch.js';

export type AppLogger = Pick<Logger, 'error'>;

export interface AppDependencies {
  corsOrigin: string;
  logger: AppLogger;
  healthChecks: HealthChecks;
  batchUploadService?: BatchUploadService;
}

export function buildApp(dependencies: AppDependencies): express.Express {
  const app = express();

  app.use(helmet());
  app.use(cors({ origin: dependencies.corsOrigin }) as RequestHandler);
  app.use(express.json({ limit: '1mb' }));
  app.use(requestId);
  app.use('/api', createHealthRouter(dependencies.healthChecks));
  if (dependencies.batchUploadService) {
    app.use('/api/batches', createBatchesRouter(dependencies.batchUploadService));
  }
  app.use(notFound);
  app.use(createErrorHandler(dependencies.logger));

  return app;
}
