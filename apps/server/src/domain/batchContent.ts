import type { ParserType } from '@loglens/contracts';

export const MAX_LOG_LINE_BYTES = 16 * 1024;

const timestampedLogHeader =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})\s+[A-Za-z][A-Za-z0-9_-]*\s+\[([^\]\r\n]+)\]\s+\S+\s+-\s+\S(?:.*)$/i;

export class BatchContentValidationError extends Error {
  constructor() {
    super('Uploaded file content does not match the selected parser.');
    this.name = 'BatchContentValidationError';
  }
}

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function isValidTimestampComponents(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
): boolean {
  if (month < 1 || month > 12) {
    return false;
  }

  const daysInMonth = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const maxDay = daysInMonth[month - 1];
  if (day < 1 || maxDay === undefined || day > maxDay) {
    return false;
  }

  return hour <= 23 && minute <= 59 && second <= 60;
}

export function validateBatchContent(parserType: ParserType, content: Buffer): void {
  const firstLine = content
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .find((line) => line.trim().length > 0);

  if (!firstLine) {
    throw new BatchContentValidationError();
  }
  if (Buffer.byteLength(firstLine, 'utf8') > MAX_LOG_LINE_BYTES) {
    throw new BatchContentValidationError();
  }

  if (parserType === 'jsonl') {
    let value: unknown;
    try {
      value = JSON.parse(firstLine);
    } catch {
      throw new BatchContentValidationError();
    }

    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new BatchContentValidationError();
    }
    return;
  }

  const match = firstLine.match(timestampedLogHeader);
  const service = match?.[7];
  if (
    !match ||
    service === undefined ||
    service.trim().length === 0 ||
    !isValidTimestampComponents(
      Number(match[1]),
      Number(match[2]),
      Number(match[3]),
      Number(match[4]),
      Number(match[5]),
      Number(match[6]),
    ) ||
    Number.isNaN(Date.parse(firstLine.split(/\s+/)[0] ?? ''))
  ) {
    throw new BatchContentValidationError();
  }
}
