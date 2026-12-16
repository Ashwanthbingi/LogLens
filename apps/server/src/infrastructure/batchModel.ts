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

const diagnosticSchema = new Schema(
  {
    sourceLine: { type: Number, required: true },
    code: { type: String, required: true },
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
    deploymentMarkerRedactedFields: { type: Number, required: true, default: 0 },
    stats: {
      totalLines: { type: Number, required: true, default: 0 },
      acceptedEvents: { type: Number, required: true, default: 0 },
      malformedRecords: { type: Number, required: true, default: 0 },
      errorGroups: { type: Number, required: true, default: 0 },
      redactedFields: { type: Number, required: true, default: 0 },
      deploymentMarkerCount: { type: Number, required: true, default: 0 },
    },
    diagnostics: { type: [diagnosticSchema], default: [] },
    errorCode: { type: String },
  },
  { timestamps: true },
);

batchSchema.index({ contentHash: 1 }, { unique: true, name: 'unique_batch_content_hash' });

export const BatchModel = mongoose.model<BatchFields>('Batch', batchSchema);

export async function ensureBatchIndexes(): Promise<void> {
  await BatchModel.createIndexes();
}
