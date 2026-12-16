import { describe, expect, it } from 'vitest';
import type { CorrelationGraph, ErrorGroup, LogEvent } from '@loglens/contracts';
import { selectEvidenceSnapshot, SNAPSHOT_CHARACTER_LIMIT, SNAPSHOT_EVENT_LIMIT } from './selectSnapshot.js';

function log(index: number, overrides: Partial<LogEvent> = {}): LogEvent {
  return {
    batchId: 'batch-1',
    eventKey: `batch-1:${index}`,
    eventType: 'log',
    sourceRecordIndex: index,
    timestamp: new Date(
      `2026-12-16T12:${String(Math.floor(index / 60)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}Z`,
    ),
    timestampStatus: 'valid',
    level: 'INFO',
    service: 'api',
    logger: 'Application',
    message: `context ${index}`,
    stackFrames: [],
    ...overrides,
  };
}

const group: ErrorGroup = {
  groupId: 'group-target',
  batchId: 'batch-1',
  fingerprint: 'fingerprint-target',
  algorithmVersion: 'fp-v1',
  service: 'api',
  messageTemplate: 'database unavailable',
  severity: 'ERROR',
  count: 45,
  firstSeen: '2026-12-16T12:00:00.000Z',
  lastSeen: '2026-12-16T12:00:44.000Z',
  sampleEventIds: ['batch-1:1'],
};

const graph: CorrelationGraph = {
  batchId: 'batch-1',
  version: 1,
  algorithmVersion: 'correlation-v1',
  nodes: [],
  edges: [],
  truncated: false,
  generatedAt: '2026-12-16T12:01:00.000Z',
};

describe('selectEvidenceSnapshot', () => {
  it('deduplicates evidence, retains counter-evidence, and applies the 40-event limit', () => {
    const targetEvents = Array.from({ length: 45 }, (_, index) =>
      log(index + 1, {
        level: 'ERROR',
        message: `database unavailable ${index}`,
        fingerprint: 'fingerprint-target',
        traceId: 'trace-target',
      }),
    );
    const traceEvents = Array.from({ length: 12 }, (_, index) =>
      log(100 + index, {
        service: 'worker',
        traceId: 'trace-target',
        message: `worker step ${index}`,
      }),
    );
    const serviceEvents = Array.from({ length: 10 }, (_, index) =>
      log(200 + index, {
        service: 'api',
        traceId: `other-${index}`,
        message: `api request ${index}`,
      }),
    );
    const deployments = Array.from({ length: 5 }, (_, index) =>
      log(300 + index, {
        eventKey: `batch-1:d:${index}`,
        sourceRecordIndex: 1_000_000 + index,
        eventType: 'deployment',
        level: 'INFO',
        timestamp: new Date(`2026-12-16T11:5${index}:00Z`),
        message: `deployment ${index}`,
        stackFrames: [],
      }),
    );
    const counters = Array.from({ length: 10 }, (_, index) =>
      log(400 + index, {
        timestamp: new Date(`2026-12-16T11:0${index}:00Z`),
        level: 'ERROR',
        message: `prior service error ${index}`,
        fingerprint: `other-fingerprint-${index}`,
      }),
    );
    const snapshot = selectEvidenceSnapshot({
      batchId: 'batch-1',
      incidentId: 'incident-1',
      targetGroupIds: [group.groupId],
      groups: [group],
      graph,
      events: [...targetEvents, ...traceEvents, ...serviceEvents, ...deployments, ...counters],
      generatedAt: new Date('2026-12-16T12:02:00Z'),
    });

    expect(snapshot.events.length).toBeLessThanOrEqual(SNAPSHOT_EVENT_LIMIT);
    expect(new Set(snapshot.events.map((event) => event.eventId)).size).toBe(snapshot.events.length);
    expect(snapshot.events.some((event) => event.selectionReasons.includes('counter-evidence'))).toBe(true);
    expect(JSON.stringify(snapshot).length).toBeLessThanOrEqual(SNAPSHOT_CHARACTER_LIMIT);
  });

  it('preserves selected group context while trimming oversized excerpts to the character budget', () => {
    const event = log(1, {
      level: 'ERROR',
      message: 'safe '.repeat(2_000),
      fingerprint: group.fingerprint,
    });
    const snapshot = selectEvidenceSnapshot({
      batchId: 'batch-1',
      incidentId: 'incident-1',
      targetGroupIds: [group.groupId],
      groups: [group],
      graph,
      events: [event],
      generatedAt: new Date('2026-12-16T12:02:00Z'),
    });
    expect(snapshot.events).toHaveLength(1);
    expect(snapshot.events[0]?.message.length).toBeLessThanOrEqual(2000);
    expect(JSON.stringify(snapshot).length).toBeLessThanOrEqual(SNAPSHOT_CHARACTER_LIMIT);
  });
});
