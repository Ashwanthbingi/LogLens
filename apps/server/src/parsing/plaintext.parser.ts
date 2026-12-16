import {
  MAX_ACCEPTED_EVENTS,
  addMalformedRecord,
  createParseResult,
  hitEventLimit,
  lineExceedsLimit,
  splitPhysicalLines,
  type ParsedLogRecord,
} from './types.js';

const plaintextHeader =
  /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2}))\s+([A-Za-z][A-Za-z0-9_-]*)\s+\[([^\]\r\n]+)\]\s+(\S+)\s+-\s+(\S.*)$/;

function isContinuation(line: string): boolean {
  return /^\s/.test(line) || line.startsWith('at ');
}

export function parsePlaintext(input: Buffer): ReturnType<typeof createParseResult> {
  const lines = splitPhysicalLines(input);
  const result = createParseResult(lines);
  let currentRecord: ParsedLogRecord | undefined;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === undefined) {
      continue;
    }

    const sourceLine = index + 1;
    if (lineExceedsLimit(line)) {
      addMalformedRecord(result, sourceLine, 'LINE_TOO_LONG');
      currentRecord = undefined;
      continue;
    }
    if (line.trim().length === 0) {
      continue;
    }

    if (isContinuation(line)) {
      if (!currentRecord) {
        addMalformedRecord(result, sourceLine, 'ORPHAN_CONTINUATION');
        continue;
      }
      currentRecord.stackLines.push(line.trim());
      currentRecord.message = `${currentRecord.message}\n${line}`;
      currentRecord.sourceLineEnd = sourceLine;
      continue;
    }

    const match = line.match(plaintextHeader);
    if (!match) {
      addMalformedRecord(result, sourceLine, 'INVALID_PLAINTEXT_HEADER');
      currentRecord = undefined;
      continue;
    }

    const [, timestamp, level, service, logger, message] = match;
    if (
      timestamp === undefined ||
      level === undefined ||
      service === undefined ||
      service.trim().length === 0 ||
      logger === undefined ||
      message === undefined
    ) {
      addMalformedRecord(result, sourceLine, 'INVALID_PLAINTEXT_HEADER');
      currentRecord = undefined;
      continue;
    }

    currentRecord = {
      sourceRecordIndex: sourceLine,
      sourceLineStart: sourceLine,
      sourceLineEnd: sourceLine,
      timestamp,
      level,
      service,
      logger,
      message,
      stackLines: [],
    };
    result.acceptedEvents.push(currentRecord);
    if (result.acceptedEvents.length === MAX_ACCEPTED_EVENTS && sourceLine < lines.length) {
      hitEventLimit(result, sourceLine + 1);
      break;
    }
  }

  return result;
}
