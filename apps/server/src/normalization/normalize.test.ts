import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseJsonl } from '../parsing/jsonl.parser.js';
import { parsePlaintext } from '../parsing/plaintext.parser.js';
import { normalizeLogRecord, sanitizeDeploymentMarkers } from './normalize.js';
import { normalizeLevel } from './level.js';
import { redactText } from './redact.js';
import { parseStackFrame } from './stackFrame.js';
import { normalizeTimestamp } from './timestamp.js';

function fixture(name: string): Buffer {
  return readFileSync(new URL(`../../test/fixtures/${name}`, import.meta.url));
}

describe('normalization', () => {
  it('normalizes valid ISO timestamps to UTC and distinguishes missing from invalid', () => {
    expect(normalizeTimestamp('2026-12-16T09:00:00+05:30')).toEqual({
      timestamp: new Date('2026-12-16T03:30:00Z'),
      timestampStatus: 'valid',
    });
    expect(normalizeTimestamp(undefined)).toEqual({ timestamp: null, timestampStatus: 'missing' });
    expect(normalizeTimestamp('')).toEqual({ timestamp: null, timestampStatus: 'missing' });
    expect(normalizeTimestamp('2026-02-31T09:00:00Z')).toEqual({
      timestamp: null,
      timestampStatus: 'invalid',
    });
    expect(normalizeTimestamp('2026-12-16T09:00:00')).toEqual({
      timestamp: null,
      timestampStatus: 'invalid',
    });
    expect(normalizeTimestamp('2026-12-16T09:00:00+0530')).toEqual({
      timestamp: new Date('2026-12-16T03:30:00Z'),
      timestampStatus: 'valid',
    });
    expect(normalizeTimestamp('2026-12-16T09:00:00+25:00')).toEqual({
      timestamp: null,
      timestampStatus: 'invalid',
    });
    const missingTimestampRecord = parseJsonl(Buffer.from('{"message":"no timestamp"}')).acceptedEvents[0];
    if (!missingTimestampRecord) {
      throw new Error('Expected the missing-timestamp record to parse.');
    }
    expect(normalizeLogRecord('batch-1', missingTimestampRecord).event).toMatchObject({
      timestamp: null,
      timestampStatus: 'missing',
    });

    const invalidTimestampRecord = parsePlaintext(
      Buffer.from('2026-02-31T09:00:00Z INFO [api] LogLens.Api - invalid date'),
    ).acceptedEvents[0];
    if (!invalidTimestampRecord) {
      throw new Error('Expected the invalid calendar date to parse as a record.');
    }
    expect(normalizeLogRecord('batch-1', invalidTimestampRecord).event).toMatchObject({
      timestamp: null,
      timestampStatus: 'invalid',
    });
  });

  it('canonicalizes known log levels and maps other values to UNKNOWN', () => {
    expect(normalizeLevel('WARNING')).toBe('WARN');
    expect(normalizeLevel('CRITICAL')).toBe('FATAL');
    expect(normalizeLevel('SEVERE')).toBe('ERROR');
    expect(normalizeLevel('verbose')).toBe('UNKNOWN');
  });

  it('redacts credentials, bearer tokens and email addresses', () => {
    const result = redactText(
      'Bearer a.b.c sk-live-secret AKIA1234567890ABCDEF password=secret "token":"json-secret" user@example.test',
    );

    expect(result.redacted).toBe(true);
    expect(result.value).toBe(
      '[REDACTED] [REDACTED] [REDACTED] [REDACTED] [REDACTED] [REDACTED]',
    );
  });

  it('sanitizes message, exception text and stack lines before event persistence', () => {
    const record = parseJsonl(fixture('secrets.jsonl')).acceptedEvents[0];
    if (!record) {
      throw new Error('Expected the synthetic secret record to parse.');
    }

    const normalized = normalizeLogRecord('batch-1', record);
    const persisted = JSON.stringify(normalized.event);

    for (const secret of [
      'abc.def.ghi',
      'hunter2',
      'abc123',
      'xyz',
      'k123',
      'sk-test-1234',
      'AKIA1234567890ABCDEF',
      'person@example.test',
      'error-secret',
      'user@example.test',
      'stack-secret',
    ]) {
      expect(persisted).not.toContain(secret);
    }
    expect(normalized.redactedFields).toBeGreaterThan(0);
    expect(normalized.event.message).toContain('[REDACTED]');
    expect(normalized.event.exceptionType).toBe('AuthError');
    expect(normalized.event.exceptionMessage).toContain('[REDACTED]');
  });

  it('extracts exception details and Java frames from plaintext continuations', () => {
    const record = parsePlaintext(fixture('multiline.log')).acceptedEvents[0];
    if (!record) {
      throw new Error('Expected the multiline fixture to produce an event.');
    }

    const event = normalizeLogRecord('batch-1', record).event;

    expect(event.exceptionType).toBe('java.lang.IllegalStateException');
    expect(event.exceptionMessage).toBe('bad request');
    expect(event.stackFrames[1]).toMatchObject({
      className: 'com.loglens.Api',
      methodName: 'handle',
      fileName: 'Api.java',
      lineNumber: 84,
    });
  });

  it('drops unsafe or overlong trace identifiers', () => {
    const record = parseJsonl(fixture('valid.jsonl')).acceptedEvents[0];
    if (!record) {
      throw new Error('Expected the synthetic valid record to parse.');
    }

    const event = normalizeLogRecord('batch-1', {
      ...record,
      traceId: 'contains spaces',
      spanId: 's'.repeat(129),
    }).event;

    expect(event).not.toHaveProperty('traceId');
    expect(event).not.toHaveProperty('spanId');
  });

  it('parses Java stack frames into structured locations', () => {
    expect(parseStackFrame('at com.loglens.Api.handle(Api.java:84)')).toEqual({
      raw: 'at com.loglens.Api.handle(Api.java:84)',
      className: 'com.loglens.Api',
      methodName: 'handle',
      fileName: 'Api.java',
      lineNumber: 84,
    });
  });

  it('sanitizes deployment marker text before it is stored', () => {
    const result = sanitizeDeploymentMarkers([
      {
        service: 'api',
        version: 'sk-test-secret',
        deployedAt: '2026-12-16T09:00:00Z',
        note: 'owner=person@example.test',
      },
    ]);

    expect(result.markers).toEqual([
      {
        service: 'api',
        version: '[REDACTED]',
        deployedAt: '2026-12-16T09:00:00Z',
        note: 'owner=[REDACTED]',
      },
    ]);
    expect(result.redactedFields).toBe(2);
  });
});
