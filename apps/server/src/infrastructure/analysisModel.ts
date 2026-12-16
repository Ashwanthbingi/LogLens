import mongoose, { Schema } from 'mongoose';
import type { CorrelationGraph, GraphEdge, GraphNode } from '@loglens/contracts';
import type { ErrorGroupRecord } from '../fingerprinting/fingerprint.js';

const errorGroupSchema = new Schema<ErrorGroupRecord>(
  {
    batchId: { type: String, required: true },
    fingerprint: { type: String, required: true },
    algorithmVersion: { type: String, required: true },
    service: { type: String, required: true },
    exceptionType: { type: String },
    messageTemplate: { type: String, required: true },
    severity: { type: String, required: true },
    count: { type: Number, required: true },
    firstSeen: { type: Date, default: null },
    lastSeen: { type: Date, default: null },
    sampleEventIds: { type: [String], default: [] },
  },
  { strict: 'throw', _id: false },
);
errorGroupSchema.add({ groupId: { type: String, required: true } });
errorGroupSchema.index({ groupId: 1 }, { unique: true, name: 'unique_error_group_id' });
errorGroupSchema.index({ batchId: 1, fingerprint: 1 }, { unique: true, name: 'unique_batch_fingerprint' });

const graphNodeSchema = new Schema<GraphNode>({}, { strict: 'throw', _id: false });
graphNodeSchema.add({
  id: { type: String, required: true },
  type: { type: String, required: true },
  label: { type: String, required: true },
  groupId: { type: String },
  service: { type: String },
  count: { type: Number },
  timestamp: { type: String },
});

const graphEdgeSchema = new Schema<GraphEdge>(
  {
    id: { type: String, required: true },
    source: { type: String, required: true },
    target: { type: String, required: true },
    type: { type: String, required: true },
    score: { type: Number, required: true },
    reason: { type: String, required: true },
    supportingEventIds: { type: [String], default: [] },
  },
  { strict: 'throw', _id: false },
);

const correlationGraphSchema = new Schema<CorrelationGraph>(
  {
    batchId: { type: String, required: true },
    version: { type: Number, required: true },
    algorithmVersion: { type: String, required: true },
    nodes: { type: [graphNodeSchema], default: [] },
    edges: { type: [graphEdgeSchema], default: [] },
    truncated: { type: Boolean, required: true },
    generatedAt: { type: String, required: true },
  },
  { strict: 'throw' },
);
correlationGraphSchema.index({ batchId: 1, version: 1 }, { unique: true, name: 'unique_batch_graph_version' });

export const ErrorGroupModel = mongoose.model<ErrorGroupRecord>('ErrorGroup', errorGroupSchema);
export const CorrelationGraphModel = mongoose.model<CorrelationGraph>('CorrelationGraph', correlationGraphSchema);

export async function ensureAnalysisIndexes(): Promise<void> {
  await Promise.all([ErrorGroupModel.createIndexes(), CorrelationGraphModel.createIndexes()]);
}
