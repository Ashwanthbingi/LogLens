import { z } from 'zod';
import { EventTypeSchema, LevelSchema } from './enums.js';

export const EventTimestampStatusSchema = z.enum(['valid', 'missing', 'invalid']);

export const StackFrameSchema = z
  .object({
    raw: z.string(),
    className: z.string().nullable(),
    methodName: z.string().nullable(),
    fileName: z.string().nullable(),
    lineNumber: z.number().int().positive().nullable(),
  })
  .strict();

export const LogEventSchema = z
  .object({
    batchId: z.string().min(1),
    eventKey: z.string().min(1),
    eventType: EventTypeSchema,
    sourceRecordIndex: z.number().int().positive(),
    sourceLineStart: z.number().int().positive().optional(),
    sourceLineEnd: z.number().int().positive().optional(),
    timestamp: z.date().nullable(),
    timestampStatus: EventTimestampStatusSchema,
    level: LevelSchema,
    service: z.string().min(1),
    logger: z.string().min(1),
    message: z.string(),
    traceId: z.string().optional(),
    spanId: z.string().optional(),
    exceptionType: z.string().optional(),
    exceptionMessage: z.string().optional(),
    stackFrames: z.array(StackFrameSchema),
    fingerprint: z.string().optional(),
    fingerprintVersion: z.string().optional(),
  })
  .strict();

export type EventTimestampStatus = z.infer<typeof EventTimestampStatusSchema>;
export type StackFrame = z.infer<typeof StackFrameSchema>;
export type LogEvent = z.infer<typeof LogEventSchema>;
