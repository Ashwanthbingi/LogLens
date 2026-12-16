import { describe, expect, it } from 'vitest';
import type { LogEvent } from '@loglens/contracts';
import { buildErrorGroups, fingerprintErrorEvent } from '../fingerprinting/fingerprint.js';
import { buildCorrelationGraph } from './buildGraph.js';

function event(index: number, overrides: Partial<LogEvent> = {}): LogEvent {
  return {
    batchId: 'batch-1',
    eventKey: `batch-1:${index}`,
    eventType: 'log',
    sourceRecordIndex: index,
    timestamp: new Date(`2026-12-15T10:00:0${index}Z`),
    timestampStatus: 'valid',
    level: 'ERROR',
    service: 'payments',
    logger: 'Payment',
    message: `connection refused request ${String(index).padStart(8, '0')}`,
    traceId: 'trace-same',
    stackFrames: [
      {
        raw: 'Payment.connect(Payment.java:8)',
        className: 'Payment',
        methodName: 'connect',
        fileName: 'Payment.java',
        lineNumber: 8,
      },
    ],
    ...overrides,
  };
}

describe('buildCorrelationGraph', () => {
  it('emits explainable trace, stack, service, and non-causal deployment edges', () => {
    const rawSource = [
      event(1),
      event(2, { message: 'database timeout request 87654321', service: 'checkout', traceId: 'trace-same' }),
      event(3, {
        eventKey: 'batch-1:d:0',
        sourceRecordIndex: 1_000_000,
        eventType: 'deployment',
        level: 'INFO',
        service: 'payments',
        timestamp: new Date('2026-12-15T09:59:50Z'),
        message: 'Deployed payments v2',
        stackFrames: [],
        traceId: undefined,
      }),
    ];
    const logs = rawSource.filter((entry) => entry.eventType === 'log');
    const source = rawSource.map((item) => {
      const fingerprint = fingerprintErrorEvent(item);
      return { ...item, ...(fingerprint ? { fingerprint } : {}) };
    });
    const groups = buildErrorGroups(
      logs.map((item) => {
        const fingerprint = fingerprintErrorEvent(item);
        return { ...item, ...(fingerprint ? { fingerprint } : {}) };
      }),
    );
    const graph = buildCorrelationGraph('batch-1', groups, source, new Date('2026-12-15T10:01:00Z'));
    expect(graph.edges.map(({ type }) => type)).toEqual(
      expect.arrayContaining([
        'belongs_to_service',
        'shares_stack_frame',
        'shares_trace',
        'temporally_near',
        'preceded_by_deployment',
      ]),
    );
    expect(graph.edges.find(({ type }) => type === 'preceded_by_deployment')?.reason).toContain('not proof of cause');
    expect(graph.nodes.length).toBeLessThanOrEqual(100);
    expect(graph.edges.length).toBeLessThanOrEqual(250);
  });

  it('orders output deterministically and excludes invalid timestamps from temporal edges', () => {
    const source = [
      event(1, { timestamp: null, timestampStatus: 'invalid' }),
      event(2, { message: 'another error 12345678', timestamp: null, timestampStatus: 'missing', traceId: undefined }),
    ];
    const groups = buildErrorGroups(
      source.map((item) => {
        const fingerprint = fingerprintErrorEvent(item);
        return { ...item, ...(fingerprint ? { fingerprint } : {}) };
      }),
    );
    const first = buildCorrelationGraph('batch-1', groups, source);
    const second = buildCorrelationGraph('batch-1', groups, source);
    expect(first.nodes.map((node) => node.id)).toEqual(second.nodes.map((node) => node.id));
    expect(first.edges.filter(({ type }) => type === 'temporally_near')).toHaveLength(0);
  });
});
