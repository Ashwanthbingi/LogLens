import {
  BatchUploadMetadataSchema,
  BatchUploadResponseSchema,
  DeploymentMarkersSchema,
  ParserTypeSchema,
  SafeErrorSchema,
} from '@loglens/contracts';
import { Router, type RequestHandler } from 'express';
import multer from 'multer';
import { rateLimit } from 'express-rate-limit';
import { BatchContentValidationError, validateBatchContent } from '../../domain/batchContent.js';
import { AppError } from '../../domain/appError.js';
import type { BatchUploadService } from '../../application/batches/uploadBatch.js';

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const allowedExtensions = new Set(['.jsonl', '.ndjson', '.log', '.txt']);
const jsonlExtensions = new Set(['.jsonl', '.ndjson']);
const plaintextExtensions = new Set(['.log', '.txt']);

interface MultipartFields {
  parserType?: unknown;
  deploymentMarkers?: unknown;
  [key: string]: unknown;
}

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot < 0 ? '' : filename.slice(dot).toLowerCase();
}

function parseMetadata(fields: MultipartFields) {
  if (Object.keys(fields).some((key) => key !== 'parserType' && key !== 'deploymentMarkers')) {
    throw new AppError(400, 'INVALID_UPLOAD_METADATA', 'Upload metadata is invalid.');
  }
  if (typeof fields.parserType !== 'string') {
    throw new AppError(400, 'PARSER_TYPE_REQUIRED', 'parserType is required.');
  }

  const parserType = ParserTypeSchema.safeParse(fields.parserType);
  if (!parserType.success) {
    throw new AppError(415, 'UNSUPPORTED_PARSER', 'The requested parser is not supported.');
  }

  let deploymentMarkers: unknown;
  if (fields.deploymentMarkers !== undefined) {
    if (typeof fields.deploymentMarkers !== 'string') {
      throw new AppError(400, 'INVALID_DEPLOYMENT_MARKERS', 'deploymentMarkers must be valid JSON.');
    }

    try {
      deploymentMarkers = JSON.parse(fields.deploymentMarkers);
    } catch {
      throw new AppError(400, 'INVALID_DEPLOYMENT_MARKERS', 'deploymentMarkers must be valid JSON.');
    }
    if (!DeploymentMarkersSchema.safeParse(deploymentMarkers).success) {
      throw new AppError(400, 'INVALID_DEPLOYMENT_MARKERS', 'deploymentMarkers do not match the required schema.');
    }
  }

  const metadata = BatchUploadMetadataSchema.safeParse({
    parserType: parserType.data,
    ...(deploymentMarkers === undefined ? {} : { deploymentMarkers }),
  });
  if (!metadata.success) {
    throw new AppError(400, 'INVALID_UPLOAD_METADATA', 'Upload metadata is invalid.');
  }

  return metadata.data;
}

function extensionMatchesParser(extension: string, parserType: 'jsonl' | 'plaintext'): boolean {
  return parserType === 'jsonl'
    ? jsonlExtensions.has(extension)
    : plaintextExtensions.has(extension);
}

export function createBatchesRouter(service: BatchUploadService): Router {
  const router = Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_FILE_SIZE,
      files: 1,
      fields: 2,
      fieldSize: 64 * 1024,
      parts: 3,
    },
    fileFilter(_request, file, callback) {
      if (!allowedExtensions.has(extensionOf(file.originalname))) {
        callback(new AppError(415, 'UNSUPPORTED_FILE_TYPE', 'The uploaded file type is not supported.'));
        return;
      }
      callback(null, true);
    },
  });

  const uploadRateLimit = rateLimit({
    windowMs: 60 * 1000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    handler(request, response) {
      const body = SafeErrorSchema.parse({
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many upload requests. Please try again later.',
          requestId: request.requestId,
          details: [],
        },
      });
      response.status(429).json(body);
    },
  });

  const handleUpload: RequestHandler<Record<string, string>, unknown, MultipartFields> = async (
    request,
    response,
  ) => {
    if (!request.file) {
      throw new AppError(400, 'FILE_REQUIRED', 'A file is required.');
    }

    const metadata = parseMetadata(request.body);
    const extension = extensionOf(request.file.originalname);
    if (!extensionMatchesParser(extension, metadata.parserType)) {
      throw new AppError(415, 'UNSUPPORTED_FILE_TYPE', 'The file extension does not match parserType.');
    }

    try {
      validateBatchContent(metadata.parserType, request.file.buffer);
    } catch (error) {
      if (error instanceof BatchContentValidationError) {
        throw new AppError(422, 'INVALID_FILE_CONTENT', 'The file content does not match parserType.');
      }
      throw error;
    }

    const result = await service.upload({
      content: request.file.buffer,
      parserType: metadata.parserType,
      deploymentMarkers: metadata.deploymentMarkers ?? [],
    });
    response.status(result.duplicate ? 200 : 202).json(BatchUploadResponseSchema.parse(result));
  };

  router.post('/', uploadRateLimit, upload.single('file'), handleUpload);
  return router;
}
