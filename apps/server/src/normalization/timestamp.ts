import type { EventTimestampStatus } from '@loglens/contracts';

export interface NormalizedTimestamp {
  timestamp: Date | null;
  timestampStatus: EventTimestampStatus;
}

const timestampPattern =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):?(\d{2}))$/;

function isValidTimestamp(value: string): boolean {
  const match = value.match(timestampPattern);
  if (!match) {
    return false;
  }

  const [, yearText, monthText, dayText, hourText, minuteText, secondText, , zone, , offsetHourText, offsetMinuteText] =
    match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  if (
    year < 1 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return false;
  }

  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (daysInMonth === undefined || day > daysInMonth) {
    return false;
  }
  if (zone !== 'Z') {
    const offsetHour = Number(offsetHourText);
    const offsetMinute = Number(offsetMinuteText);
    if (offsetHour > 23 || offsetMinute > 59) {
      return false;
    }
  }

  const parseableValue = value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  return !Number.isNaN(Date.parse(parseableValue));
}

export function normalizeTimestamp(value: unknown): NormalizedTimestamp {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return { timestamp: null, timestampStatus: 'missing' };
  }

  const normalized = value.trim();
  if (!isValidTimestamp(normalized)) {
    return { timestamp: null, timestampStatus: 'invalid' };
  }

  const parseableValue = normalized.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  return { timestamp: new Date(parseableValue), timestampStatus: 'valid' };
}
