import type { DeploymentMarker } from '@loglens/contracts';
import { type LogEvent } from '@loglens/contracts';
import { normalizeLevel } from './level.js';
import { redactText } from './redact.js';
import { parseStackFrame } from './stackFrame.js';
import { normalizeTimestamp } from './timestamp.js';
import type { ParsedLogRecord } from '../parsing/types.js';

export interface NormalizedEvent {
  event: LogEvent;
  redactedFields: number;
}

export interface SanitizedDeploymentMarkers {
  markers: DeploymentMarker[];
  redactedFields: number;
}

function normalizedText(value: unknown, fallback: string): { value: string; redacted: boolean } {
  const text = typeof value === 'string' ? value.trim() : '';
  return redactText(text.length > 0 ? text : fallback);
}

function safeTraceId(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const normalized = value.trim();
  return normalized.length > 0 && normalized.length <= 128 && /^[A-Za-z0-9._:-]+$/.test(normalized)
    ? normalized
    : undefined;
}

const exceptionPattern = /^\s*([A-Za-z_$][\w.$]*(?:Exception|Error|Throwable))(?::\s*(.*))?$/;

function exceptionParts(record: ParsedLogRecord): { type?: string; message?: string } {
  const explicitType = typeof record.exceptionType === 'string' ? record.exceptionType : undefined;
  const explicitMessage = typeof record.exceptionMessage === 'string' ? record.exceptionMessage : undefined;
  if (explicitType || explicitMessage) {
    return { type: explicitType, message: explicitMessage };
  }

  const candidates = [...record.stackLines, record.message];
  for (const candidate of candidates) {
    const match = candidate.match(exceptionPattern);
    if (match?.[1] !== undefined) {
      return { type: match[1], ...(match[2] === undefined ? {} : { message: match[2] }) };
    }
  }
  return {};
}

export function normalizeLogRecord(batchId: string, record: ParsedLogRecord): NormalizedEvent {
  const message = redactText(record.message);
  const service = normalizedText(record.service, 'unknown');
  const logger = normalizedText(record.logger, 'unknown');
  const traceId = safeTraceId(record.traceId);
  const spanId = safeTraceId(record.spanId);
  const exception = exceptionParts(record);
  const exceptionType = exception.type === undefined ? undefined : redactText(exception.type);
  const exceptionMessage =
    exception.message === undefined ? undefined : redactText(exception.message);
  const stackFrames = record.stackLines.map((line) => parseStackFrame(redactText(line).value));
  const timestamp = normalizeTimestamp(record.timestamp);
  const redactedFields = [
    message.redacted,
    service.redacted,
    logger.redacted,
    exceptionType?.redacted ?? false,
    exceptionMessage?.redacted ?? false,
    ...record.stackLines.map((line) => redactText(line).redacted),
  ].filter(Boolean).length;

  return {
    event: {
      batchId,
      eventKey: `${batchId}:${record.sourceRecordIndex}`,
      eventType: 'log',
      sourceRecordIndex: record.sourceRecordIndex,
      sourceLineStart: record.sourceLineStart,
      sourceLineEnd: record.sourceLineEnd,
      timestamp: timestamp.timestamp,
      timestampStatus: timestamp.timestampStatus,
      level: normalizeLevel(record.level),
      service: service.value,
      logger: logger.value,
      message: message.value,
      ...(traceId === undefined ? {} : { traceId }),
      ...(spanId === undefined ? {} : { spanId }),
      ...(exceptionType === undefined ? {} : { exceptionType: exceptionType.value }),
      ...(exceptionMessage === undefined ? {} : { exceptionMessage: exceptionMessage.value }),
      stackFrames,
    },
    redactedFields,
  };
}

export function sanitizeDeploymentMarkers(
  markers: readonly DeploymentMarker[],
): SanitizedDeploymentMarkers {
  let redactedFields = 0;
  const sanitized = markers.map((marker) => {
    const service = redactText(marker.service.trim());
    const version = redactText(marker.version.trim());
    const note = marker.note === undefined ? undefined : redactText(marker.note);
    redactedFields += Number(service.redacted) + Number(version.redacted) + Number(note?.redacted ?? false);
    return {
      service: service.value,
      version: version.value,
      deployedAt: marker.deployedAt,
      ...(note === undefined ? {} : { note: note.value }),
    };
  });
  return { markers: sanitized, redactedFields };
}

export function normalizeDeploymentMarker(
  batchId: string,
  marker: DeploymentMarker,
  index: number,
): NormalizedEvent {
  const service = normalizedText(marker.service, 'unknown');
  const version = redactText(marker.version);
  const note = marker.note === undefined ? undefined : redactText(marker.note);
  const message = redactText(
    `Deployed version ${version.value}${note === undefined || note.value.length === 0 ? '' : `: ${note.value}`}`,
  );
  const timestamp = normalizeTimestamp(marker.deployedAt);

  return {
    event: {
      batchId,
      eventKey: `${batchId}:d:${index}`,
      eventType: 'deployment',
      sourceRecordIndex: 1_000_000 + index,
      timestamp: timestamp.timestamp,
      timestampStatus: timestamp.timestampStatus,
      level: 'INFO',
      service: service.value,
      logger: 'deployment',
      message: message.value,
      stackFrames: [],
    },
    redactedFields: [
      service.redacted,
      version.redacted,
      note?.redacted ?? false,
      message.redacted,
    ].filter(Boolean).length,
  };
}
