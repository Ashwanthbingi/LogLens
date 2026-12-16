import {
  MAX_ACCEPTED_EVENTS,
  addMalformedRecord,
  createParseResult,
  hitEventLimit,
  lineExceedsLimit,
  splitPhysicalLines,
  type ParsedLogRecord,
} from './types.js';

function firstPresent(object: Record<string, unknown>, primary: string, alias: string): unknown {
  if (Object.hasOwn(object, primary)) {
    return object[primary];
  }
  return object[alias];
}

function parseStackLines(value: unknown): string[] | null {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value) || !value.every((line): line is string => typeof line === 'string')) {
    return null;
  }
  return value;
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toRecord(value: Record<string, unknown>, sourceLine: number): ParsedLogRecord | null {
  const message = firstPresent(value, 'message', 'msg');
  if (typeof message !== 'string') {
    return null;
  }

  const stackValue = Object.hasOwn(value, 'stackFrames') ? value.stackFrames : value.stack;
  const stackLines = parseStackLines(stackValue);
  if (!stackLines) {
    return null;
  }
  const exceptionType =
    typeof value.exceptionType === 'string'
      ? value.exceptionType
      : typeof value.exception === 'string'
        ? value.exception
        : value.exceptionType;

  return {
    sourceRecordIndex: sourceLine,
    sourceLineStart: sourceLine,
    sourceLineEnd: sourceLine,
    timestamp: firstPresent(value, 'timestamp', 'time'),
    level: firstPresent(value, 'level', 'severity'),
    service: firstPresent(value, 'service', 'app'),
    logger: value.logger,
    message,
    traceId: firstPresent(value, 'trace_id', 'traceId'),
    spanId: firstPresent(value, 'span_id', 'spanId'),
    exceptionType,
    exceptionMessage: value.exceptionMessage,
    stackLines,
  };
}

export function parseJsonl(input: Buffer): ReturnType<typeof createParseResult> {
  const lines = splitPhysicalLines(input);
  const result = createParseResult(lines);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === undefined) {
      continue;
    }

    const sourceLine = index + 1;
    if (lineExceedsLimit(line)) {
      addMalformedRecord(result, sourceLine, 'LINE_TOO_LONG');
      continue;
    }
    if (line.trim().length === 0) {
      continue;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      addMalformedRecord(result, sourceLine, 'INVALID_JSON');
      continue;
    }

    if (!isJsonObject(parsed)) {
      addMalformedRecord(result, sourceLine, 'NON_OBJECT_RECORD');
      continue;
    }

    const record = toRecord(parsed, sourceLine);
    if (!record) {
      addMalformedRecord(result, sourceLine, 'INVALID_RECORD_SHAPE');
      continue;
    }

    result.acceptedEvents.push(record);
    if (result.acceptedEvents.length === MAX_ACCEPTED_EVENTS && sourceLine < lines.length) {
      hitEventLimit(result, sourceLine + 1);
      break;
    }
  }

  return result;
}
