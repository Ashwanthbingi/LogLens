import {
  DiagnosticCheckSchema,
  EvidenceSnapshotSchema,
  HypothesisSchema,
  IncidentStatusSchema,
} from '@loglens/contracts';
import mongoose, { Schema } from 'mongoose';
import type { IncidentRecord, InvestigationRecord } from '../application/investigation/investigationPorts.js';

const incidentSchema = new Schema<IncidentRecord>(
  {
    incidentId: { type: String, required: true },
    batchId: { type: String, required: true, index: true },
    title: { type: String, required: true, maxlength: 160 },
    selectedGroupIds: { type: [String], required: true },
    status: { type: String, enum: IncidentStatusSchema.options, default: 'open', required: true },
  },
  { timestamps: true, strict: 'throw' },
);

incidentSchema.index({ incidentId: 1 }, { unique: true, name: 'unique_incident_id' });

const runSchema = new Schema<InvestigationRecord>(
  {
    investigationId: { type: String, required: true },
    incidentId: { type: String, required: true, index: true },
    batchId: { type: String, required: true, index: true },
    status: { type: String, enum: ['queued', 'running', 'completed', 'failed'], required: true, default: 'queued' },
    stage: {
      type: String,
      enum: ['snapshot', 'hypotheses', 'checks', 'validation', 'complete'],
      required: true,
      default: 'snapshot',
    },
    targetGroupIds: { type: [String], required: true },
    snapshot: {
      type: Schema.Types.Mixed,
      validate: (value: unknown) => EvidenceSnapshotSchema.safeParse(value).success,
    },
    hypotheses: {
      type: [Schema.Types.Mixed],
      default: undefined,
      validate: (value: unknown) =>
        Array.isArray(value) && value.every((item) => HypothesisSchema.safeParse(item).success),
    },
    diagnosticChecks: {
      type: [Schema.Types.Mixed],
      default: undefined,
      validate: (value: unknown) =>
        Array.isArray(value) && value.every((item) => DiagnosticCheckSchema.safeParse(item).success),
    },
    provider: { type: String },
    model: { type: String },
    errorCode: { type: String },
    completedAt: { type: Date },
    leaseToken: { type: String },
    leaseUntil: { type: Date },
  },
  { timestamps: true, strict: 'throw' },
);
runSchema.index({ investigationId: 1 }, { unique: true, name: 'unique_investigation_id' });
runSchema.index({ incidentId: 1, createdAt: -1 }, { name: 'incident_history' });

export const IncidentModel = mongoose.model<IncidentRecord>('Incident', incidentSchema);
export const InvestigationModel = mongoose.model<InvestigationRecord>('Investigation', runSchema);

export async function ensureInvestigationIndexes(): Promise<void> {
  await Promise.all([IncidentModel.createIndexes(), InvestigationModel.createIndexes()]);
}
