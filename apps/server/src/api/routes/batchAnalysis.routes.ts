import {
  BatchListSchema,
  BatchSummarySchema,
  CorrelationGraphSchema,
  ErrorGroupListSchema,
  EventPageSchema,
} from '@loglens/contracts';
import { Router } from 'express';
import type { BatchReadService } from '../../application/batches/readBatch.js';

export function createBatchAnalysisRouter(service: BatchReadService): Router {
  const router = Router();

  router.get('/', async (_request, response) => {
    response.json(
      BatchListSchema.parse({
        items: (await service.listRecent()).map((batch) => BatchSummarySchema.parse(batch)),
      }),
    );
  });

  router.get('/:batchId/events', async (request, response) => {
    if (Object.values(request.query).some((value) => typeof value !== 'string')) {
      response.status(400).json({
        error: {
          code: 'INVALID_QUERY',
          message: 'Query parameters must be supplied once.',
          requestId: request.requestId,
          details: [],
        },
      });
      return;
    }
    const result = await service.getEvents(request.params.batchId ?? '', {
      ...(typeof request.query.cursor === 'string' ? { cursor: request.query.cursor } : {}),
      ...(typeof request.query.limit === 'string' ? { limit: request.query.limit } : {}),
      ...(typeof request.query.level === 'string' ? { level: request.query.level } : {}),
      ...(typeof request.query.service === 'string' ? { service: request.query.service } : {}),
      ...(typeof request.query.groupId === 'string' ? { groupId: request.query.groupId } : {}),
    });
    response.json(EventPageSchema.parse(result));
  });

  router.get('/:batchId/groups', async (request, response) => {
    response.json(ErrorGroupListSchema.parse(await service.getGroups(request.params.batchId ?? '')));
  });

  router.get('/:batchId/graph', async (request, response) => {
    response.json(CorrelationGraphSchema.parse(await service.getGraph(request.params.batchId ?? '')));
  });

  router.get('/:batchId', async (request, response) => {
    response.json(BatchSummarySchema.parse(await service.getBatch(request.params.batchId ?? '')));
  });

  router.delete('/:batchId', async (request, response) => {
    await service.deleteBatch(request.params.batchId ?? '');
    response.status(204).end();
  });

  return router;
}
