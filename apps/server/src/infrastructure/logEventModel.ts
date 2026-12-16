import {
  EventTimestampStatusSchema,
  EventTypeSchema,
  LevelSchema,
  type LogEvent,
  type StackFrame,
} from '@loglens/contracts';
import mongoose, { Schema } from 'mongoose';

export type LogEventFields = LogEvent;

const stackFrameSchema = new Schema<StackFrame>(
  {
    raw: { type: String, required: true },
    className: { type: String, default: null },
    methodName: { type: String, default: null },
    fileName: { type: String, default: null },
    lineNumber: { type: Number, default: null },
  },
  { _id: false, strict: 'throw' },
);

const logEventSchema = new Schema<LogEventFields>(
  {
    batchId: { type: String, required: true },
    eventKey: { type: String, required: true },
    eventType: { type: String, enum: EventTypeSchema.options, required: true },
    sourceRecordIndex: { type: Number, required: true },
    sourceLineStart: { type: Number },
    sourceLineEnd: { type: Number },
    timestamp: { type: Date, default: null },
    timestampStatus: { type: String, enum: EventTimestampStatusSchema.options, required: true },
    level: { type: String, enum: LevelSchema.options, required: true },
    service: { type: String, required: true },
    logger: { type: String, required: true },
    message: { type: String, required: true },
    traceId: { type: String },
    spanId: { type: String },
    exceptionType: { type: String },
    exceptionMessage: { type: String },
    stackFrames: { type: [stackFrameSchema], default: [] },
    fingerprint: { type: String },
    fingerprintVersion: { type: String },
  },
  { strict: 'throw' },
);

logEventSchema.index({ batchId: 1, eventKey: 1 }, { unique: true, name: 'unique_batch_event_key' });
logEventSchema.index({ batchId: 1, timestamp: 1 }, { name: 'batch_timestamp' });
logEventSchema.index({ batchId: 1, fingerprint: 1, timestamp: 1 }, { name: 'batch_fingerprint_timestamp' });
logEventSchema.index({ batchId: 1, traceId: 1 }, { name: 'batch_trace' });

export const LogEventModel = mongoose.model<LogEventFields>('LogEvent', logEventSchema);

export async function ensureLogEventIndexes(): Promise<void> {
  await LogEventModel.createIndexes();
}
