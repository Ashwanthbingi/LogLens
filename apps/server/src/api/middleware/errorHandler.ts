import { randomUUID } from 'node:crypto';
import { SafeErrorSchema } from '@loglens/contracts';
import type { ErrorRequestHandler } from 'express';
import multer from 'multer';
import type { AppLogger } from '../../app.js';
import { AppError } from '../../domain/appError.js';

export function createErrorHandler(logger: AppLogger): ErrorRequestHandler {
  return (error: unknown, req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }

    if (!req.requestId) {
      req.requestId = randomUUID();
    }
    res.setHeader('X-Request-Id', req.requestId);

    let safeError: AppError | undefined;
    if (error instanceof AppError) {
      safeError = error;
    } else if (error instanceof multer.MulterError) {
      safeError =
        error.code === 'LIMIT_FILE_SIZE'
          ? new AppError(413, 'UPLOAD_TOO_LARGE', 'Uploaded files must be 5 MB or smaller.')
          : new AppError(400, 'INVALID_MULTIPART_UPLOAD', 'The multipart upload is invalid.');
    }

    if (safeError) {
      const body = SafeErrorSchema.parse({
        error: {
          code: safeError.code,
          message: safeError.message,
          requestId: req.requestId,
          details: [],
        },
      });
      res.status(safeError.statusCode).json(body);
      return;
    }

    logger.error({ err: error, requestId: req.requestId }, 'Unhandled request error');

    const body = SafeErrorSchema.parse({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Unexpected server error',
        requestId: req.requestId,
        details: [],
      },
    });
    res.status(500).json(body);
  };
}
