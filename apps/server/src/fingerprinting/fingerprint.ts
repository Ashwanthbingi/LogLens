import { createHash } from 'node:crypto';
import type { Level, LogEvent } from '@loglens/contracts';

export const FINGERPRINT_ALGORITHM_VERSION = 'fp-v1';

export interface EventWithFingerprint extends LogEvent {
  fingerprint?: string;
  fingerprintVersion?: string;
}

export interface ErrorGroupRecord {
  groupId: string;
  batchId: string;
  fingerprint: string;
  algorithmVersion: string;
  service: string;
  exceptionType?: string;
  messageTemplate: string;
  severity: Level;
  count: number;
  firstSeen: Date | null;
  lastSeen: Date | null;
  sampleEventIds: string[];
}

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function canonicalizeErrorMessage(message: string): string {
  return message
    .toLowerCase()
    .replace(/\b(?:19|20)\d{2}-\d{2}-\d{2}t\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:z|[+-]\d{2}:?\d{2})\b/gi, '<timestamp>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi, '<uuid>')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '<ip>')
    .replace(/\b[a-f0-9]{12,}\b/gi, '<hex-id>')
    .replace(/\b(request(?:[_ -]?id)?|trace(?:[_ -]?id)?|session(?:[_ -]?id)?)\s*[:=]\s*[\w-]+/gi, '$1=<id>')
    .replace(/\b(request|trace|session)\s+[\w-]{6,}\b/gi, '$1 <id>')
    .replace(/\b\d+(?:\.\d+)?\s*(?:milliseconds?|msecs?|ms|seconds?|secs?|s)\b/gi, '<duration>')
    .replace(/\s+/g, ' ')
    .trim();
}

function stableFrames(event: LogEvent): string[] {
  return event.stackFrames
    .map((frame) =>
      [frame.className, frame.methodName, frame.fileName, frame.lineNumber]
        .filter((part) => part !== null && part !== undefined && part !== '')
        .join('.')
        .toLowerCase(),
    )
    .filter(Boolean)
    .slice(0, 2);
}

export function fingerprintErrorEvent(event: LogEvent): string | undefined {
  if (event.eventType !== 'log' || (event.level !== 'ERROR' && event.level !== 'FATAL')) {
    return undefined;
  }
  const canonical = [
    FINGERPRINT_ALGORITHM_VERSION,
    event.service.trim().toLowerCase() || 'unknown',
    event.exceptionType?.trim().toLowerCase() ?? '',
    canonicalizeErrorMessage(event.message),
    ...stableFrames(event),
  ].join('|');
  return hash(canonical);
}

export function fingerprintEvents(events: readonly LogEvent[]): EventWithFingerprint[] {
  return events.map((event) => {
    const fingerprint = fingerprintErrorEvent(event);
    return fingerprint ? { ...event, fingerprint, fingerprintVersion: FINGERPRINT_ALGORITHM_VERSION } : event;
  });
}

const severityRank: Record<Level, number> = {
  TRACE: 0,
  DEBUG: 1,
  INFO: 2,
  UNKNOWN: 2,
  WARN: 3,
  ERROR: 4,
  FATAL: 5,
};

export function buildErrorGroups(events: readonly EventWithFingerprint[]): ErrorGroupRecord[] {
  const groups = new Map<string, EventWithFingerprint[]>();
  for (const event of events) {
    if (!event.fingerprint) continue;
    const group = groups.get(event.fingerprint) ?? [];
    group.push(event);
    groups.set(event.fingerprint, group);
  }

  return [...groups.entries()]
    .map(([fingerprint, records]) => {
      const ordered = [...records].sort((a, b) => a.sourceRecordIndex - b.sourceRecordIndex);
      const first = ordered[0];
      if (!first) throw new Error('Fingerprint group unexpectedly has no events.');
      const timestamps = records
        .map(({ timestamp, timestampStatus }) => (timestampStatus === 'valid' ? timestamp : null))
        .filter((timestamp): timestamp is Date => timestamp instanceof Date && !Number.isNaN(timestamp.getTime()))
        .sort((a, b) => a.getTime() - b.getTime());
      const firstSeen = timestamps[0] ?? null;
      const lastSeen = timestamps[timestamps.length - 1] ?? null;
      const severity = records.reduce<Level>(
        (highest, event) => (severityRank[event.level] > severityRank[highest] ? event.level : highest),
        'TRACE',
      );
      const groupId = `eg_${hash(`${first.batchId}|${fingerprint}`).slice(0, 32)}`;
      return {
        groupId,
        batchId: first.batchId,
        fingerprint,
        algorithmVersion: FINGERPRINT_ALGORITHM_VERSION,
        service: first.service,
        ...(first.exceptionType === undefined ? {} : { exceptionType: first.exceptionType }),
        messageTemplate: canonicalizeErrorMessage(first.message),
        severity,
        count: records.length,
        firstSeen,
        lastSeen,
        sampleEventIds: ordered.slice(0, 5).map(({ eventKey }) => eventKey),
      };
    })
    .sort((a, b) => a.groupId.localeCompare(b.groupId));
}
