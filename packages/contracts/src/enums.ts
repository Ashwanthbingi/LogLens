import { z } from 'zod';

// ── Level ────────────────────────────────────────────────────────────────
export const LevelSchema = z.enum(['TRACE', 'DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL', 'UNKNOWN']);
export type Level = z.infer<typeof LevelSchema>;

// ── ParserType ──────────────────────────────────────────────────────────
export const ParserTypeSchema = z.enum(['jsonl', 'plaintext']);
export type ParserType = z.infer<typeof ParserTypeSchema>;

// ── BatchStatus ─────────────────────────────────────────────────────────
export const BatchStatusSchema = z.enum(['queued', 'parsing', 'correlating', 'completed', 'partial', 'failed']);
export type BatchStatus = z.infer<typeof BatchStatusSchema>;

// ── IncidentStatus ──────────────────────────────────────────────────────
export const IncidentStatusSchema = z.enum(['open', 'triaged', 'resolved']);
export type IncidentStatus = z.infer<typeof IncidentStatusSchema>;

// ── EventType ───────────────────────────────────────────────────────────
export const EventTypeSchema = z.enum(['log', 'deployment']);
export type EventType = z.infer<typeof EventTypeSchema>;
