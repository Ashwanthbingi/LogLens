import { BatchStatusSchema, ParserTypeSchema, type DeploymentMarker } from '@loglens/contracts';
import mongoose, { Schema } from 'mongoose';
import type { BatchRecord } from '../domain/batch.js';

export type BatchFields = Omit<BatchRecord, 'batchId'>;

const deploymentMarkerSchema = new Schema<DeploymentMarker>(
  {
    service: { type: String, required: true },
    version: { type: String, required: true },
    deployedAt: { type: String, required: true },
    note: { type: String },
  },
  { _id: false, strict: 'throw' },
);

const batchSchema = new Schema<BatchFields>(
  {
    contentHash: { type: String, required: true },
    parserType: { type: String, enum: ParserTypeSchema.options, required: true },
    status: { type: String, enum: BatchStatusSchema.options, required: true },
    byteLength: { type: Number, required: true },
    deploymentMarkers: { type: [deploymentMarkerSchema], default: [] },
    errorCode: { type: String },
  },
  { timestamps: true },
);

batchSchema.index({ contentHash: 1 }, { unique: true, name: 'unique_batch_content_hash' });

export const BatchModel = mongoose.model<BatchFields>('Batch', batchSchema);

export async function ensureBatchIndexes(): Promise<void> {
  await BatchModel.createIndexes();
}
