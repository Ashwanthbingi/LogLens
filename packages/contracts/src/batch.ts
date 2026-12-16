import { z } from 'zod';
import { BatchStatusSchema, ParserTypeSchema } from './enums.js';

export const DeploymentMarkerSchema = z
  .object({
    service: z.string().trim().min(1),
    version: z.string().trim().min(1),
    deployedAt: z.iso.datetime({ offset: true }),
    note: z.string().optional(),
  })
  .strict();

export const DeploymentMarkersSchema = z.array(DeploymentMarkerSchema);

export const BatchUploadMetadataSchema = z
  .object({
    parserType: ParserTypeSchema,
    deploymentMarkers: DeploymentMarkersSchema.optional(),
  })
  .strict();

export const BatchUploadResponseSchema = z
  .object({
    batchId: z.string().min(1),
    status: BatchStatusSchema,
    duplicate: z.boolean(),
  })
  .strict();

export type DeploymentMarker = z.infer<typeof DeploymentMarkerSchema>;
export type BatchUploadMetadata = z.infer<typeof BatchUploadMetadataSchema>;
export type BatchUploadResponse = z.infer<typeof BatchUploadResponseSchema>;
