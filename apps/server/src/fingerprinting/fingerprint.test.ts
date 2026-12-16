import { describe, expect, it } from 'vitest';
import type { LogEvent } from '@loglens/contracts';
import { buildErrorGroups, canonicalizeErrorMessage, fingerprintErrorEvent } from './fingerprint.js';

function event(overrides: Partial<LogEvent> = {}): LogEvent {
  return {
    batchId: 'batch-1',
    eventKey: `batch-1:${overrides.sourceRecordIndex ?? 1}`,
    eventType: 'log',
    sourceRecordIndex: 1,
    timestamp: new Date('2026-12-15T10:00:00Z'),
    timestampStatus: 'valid',
    level: 'ERROR',
    service: 'payments',
    logger: 'PaymentService',
    message: 'connection refused request 9f12ab34',
    stackFrames: [],
    ...overrides,
  };
}

describe('error fingerprinting', () => {
  it('normalizes volatile request IDs, timestamps, IPs, UUIDs, and durations', () => {
    expect(canonicalizeErrorMessage('Request 9f12ab34 failed in 20 ms at 10.0.0.1')).toBe(
      'request <id> failed in <duration> at <ip>',
    );
  });

  it('is deterministic while separating service, exception type, and stable stack frames', () => {
    const first = event();
    const dynamic = event({ message: 'connection refused request 1a23bc45', sourceRecordIndex: 2 });
    expect(fingerprintErrorEvent(first)).toBe(fingerprintErrorEvent(dynamic));
    expect(fingerprintErrorEvent(first)).not.toBe(fingerprintErrorEvent(event({ service: 'orders' })));
    expect(fingerprintErrorEvent(first)).not.toBe(fingerprintErrorEvent(event({ exceptionType: 'TimeoutError' })));
    expect(fingerprintErrorEvent(first)).not.toBe(
      fingerprintErrorEvent(
        event({
          stackFrames: [
            {
              raw: 'A.m(A.java:1)',
              className: 'A',
              methodName: 'm',
              fileName: 'A.java',
              lineNumber: 1,
            },
          ],
        }),
      ),
    );
  });

  it('keeps fingerprints stable when message timestamps and UUIDs change', () => {
    const first = event({
      message: 'payment failed at 2026-12-15T10:00:00Z request 550e8400-e29b-41d4-a716-446655440000',
    });
    const changedIdentifiers = event({
      message: 'payment failed at 2026-12-16T11:30:45.123+00:00 request 6ba7b810-9dad-41d1-80b4-00c04fd430c8',
      sourceRecordIndex: 2,
    });

    expect(canonicalizeErrorMessage(first.message)).toBe('payment failed at <timestamp> request <uuid>');
    expect(canonicalizeErrorMessage(changedIdentifiers.message)).toBe('payment failed at <timestamp> request <uuid>');
    expect(fingerprintErrorEvent(first)).toBe(fingerprintErrorEvent(changedIdentifiers));
  });

  it('groups only errors and records stable samples and valid time bounds', () => {
    const events = [
      event(),
      event({ eventKey: 'batch-1:2', sourceRecordIndex: 2, timestamp: new Date('2026-12-15T10:01:00Z') }),
      event({ eventKey: 'batch-1:3', sourceRecordIndex: 3, level: 'INFO' }),
    ];
    const groups = buildErrorGroups(
      events.map((item) => ({
        ...item,
        ...(fingerprintErrorEvent(item) ? { fingerprint: fingerprintErrorEvent(item) } : {}),
      })),
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]?.count).toBe(2);
    expect(groups[0]?.sampleEventIds).toEqual(['batch-1:1', 'batch-1:2']);
    expect(groups[0]?.firstSeen?.toISOString()).toBe('2026-12-15T10:00:00.000Z');
  });
});
