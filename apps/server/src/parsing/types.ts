import { MAX_LOG_LINE_BYTES as MAX_UPLOAD_LOG_LINE_BYTES } from '../domain/batchContent.js';

export const MAX_LOG_LINE_BYTES = MAX_UPLOAD_LOG_LINE_BYTES;
export const MAX_ACCEPTED_EVENTS = 10_000;
export const MAX_DIAGNOSTICS = 25;

export interface ParsedLogRecord {
  sourceRecordIndex: number;
  sourceLineStart: number;
  sourceLineEnd: number;
  timestamp: unknown;
  level: unknown;
  service: unknown;
  logger: unknown;
  message: string;
  traceId?: unknown;
  spanId?: unknown;
  exceptionType?: unknown;
  exceptionMessage?: unknown;
  stackLines: string[];
}

export interface ParseDiagnostic {
  sourceLine: number;
  code: string;
}

export interface ParseResult {
  totalLines: number;
  acceptedEvents: ParsedLogRecord[];
  malformedRecords: number;
  diagnostics: ParseDiagnostic[];
}

export function splitPhysicalLines(input: Buffer): string[] {
  const text = input.toString('utf8').replace(/^\uFEFF/, '');
  if (text.length === 0) {
    return [];
  }

  const lines = text.split(/\r\n|\n|\r/);
  if (text.endsWith('\n') || text.endsWith('\r')) {
    lines.pop();
  }
  return lines;
}

export function lineExceedsLimit(line: string): boolean {
  return Buffer.byteLength(line, 'utf8') > MAX_LOG_LINE_BYTES;
}

export function addMalformedRecord(result: ParseResult, sourceLine: number, code: string): void {
  result.malformedRecords += 1;
  addDiagnostic(result, sourceLine, code);
}

export function addDiagnostic(result: ParseResult, sourceLine: number, code: string): void {
  if (result.diagnostics.length < MAX_DIAGNOSTICS) {
    result.diagnostics.push({ sourceLine, code });
  }
}

export function hitEventLimit(result: ParseResult, sourceLine: number): void {
  addDiagnostic(result, sourceLine, 'EVENT_LIMIT_REACHED');
}

export function createParseResult(lines: string[]): ParseResult {
  return {
    totalLines: lines.length,
    acceptedEvents: [],
    malformedRecords: 0,
    diagnostics: [],
  };
}
