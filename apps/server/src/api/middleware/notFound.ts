import { SafeErrorSchema } from '@loglens/contracts';
import type { RequestHandler } from 'express';

export const notFound: RequestHandler = (req, res) => {
  const body = SafeErrorSchema.parse({
    error: {
      code: 'NOT_FOUND',
      message: 'Route not found',
      requestId: req.requestId,
      details: [],
    },
  });
  res.status(404).json(body);
};
