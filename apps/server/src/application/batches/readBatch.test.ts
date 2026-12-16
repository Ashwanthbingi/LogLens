import { describe, expect, it } from 'vitest';
import type { CorrelationGraph, ErrorGroup, LogEvent } from '@loglens/contracts';
import type { BatchRecord } from '../../domain/batch.js';
import type { AnalysisRepositoryPort, BatchRepository, EventPageQuery, LogEventRepository } from './batchPorts.js';
import { createBatchReadService } from './readBatch.js';

const batch: BatchRecord = {
  batchId: 'batch-1',
  contentHash: 'hash',
  parserType: 'jsonl',
  status: 'completed',
  byteLength: 100,
  deploymentMarkers: [],
  deploymentMarkerRedactedFields: 0,
  stats: {
    totalLines: 3,
    acceptedEvents: 3,
    malformedRecords: 0,
    errorGroups: 1,
    redactedFields: 0,
    deploymentMarkerCount: 0,
  },
  diagnostics: [],
  createdAt: new Date('2026-12-16T10:00:00Z'),
};

const group: ErrorGroup = {
  groupId: 'group-1',
  batchId: 'batch-1',
  fingerprint: 'fp-error',
  algorithmVersion: 'fp-v1',
  service: 'payments',
  messageTemplate: 'connection refused',
  severity: 'ERROR',
  count: 2,
  firstSeen: '2026-12-16T10:00:00.000Z',
  lastSeen: '2026-12-16T10:00:02.000Z',
  sampleEventIds: ['batch-1:1'],
};

function makeEvent(index: number, overrides: Partial<LogEvent> = {}): LogEvent {
  return {
    batchId: 'batch-1',
    eventKey: `batch-1:${index}`,
    eventType: 'log',
    sourceRecordIndex: index,
    sourceLineStart: index,
    sourceLineEnd: index,
    timestamp: new Date(`2026-12-16T10:00:0${index}Z`),
    timestampStatus: 'valid',
    level: index === 3 ? 'INFO' : 'ERROR',
    service: 'payments',
    logger: 'PaymentRepository',
    message: index === 3 ? 'healthy' : 'connection refused',
    stackFrames: [],
    ...(index === 3 ? {} : { fingerprint: 'fp-error' }),
    ...overrides,
  };
}

class FakeBatchRepository implements BatchRepository {
  async create(): Promise<BatchRecord> {
    return batch;
  }
  async findByContentHash(): Promise<BatchRecord | null> {
    return batch;
  }
  async findById(): Promise<BatchRecord | null> {
    return batch;
  }
  async listRecent(): Promise<BatchRecord[]> {
    return [batch];
  }
  async deleteById(): Promise<boolean> {
    return true;
  }
  async transitionStatus(): Promise<boolean> {
    return true;
  }
  async setProcessingResult(): Promise<boolean> {
    return true;
  }
}

class FakeEventRepository implements LogEventRepository {
  readonly records = [makeEvent(1), makeEvent(2), makeEvent(3)];
  lastPageQuery?: EventPageQuery;

  async upsertMany(): Promise<void> {}
  async listForBatch(): Promise<LogEvent[]> {
    return this.records;
  }
  async findPage(batchId: string, query: EventPageQuery): Promise<LogEvent[]> {
    this.lastPageQuery = query;
    return this.records
      .filter((event) => event.batchId === batchId)
      .filter(
        (event) => query.afterSourceRecordIndex === undefined || event.sourceRecordIndex > query.afterSourceRecordIndex,
      )
      .filter((event) => query.level === undefined || event.level === query.level)
      .filter((event) => query.service === undefined || event.service === query.service)
      .filter((event) => query.fingerprint === undefined || event.fingerprint === query.fingerprint)
      .slice(0, query.limit);
  }
  async countForBatch(
    batchId: string,
    query: Omit<EventPageQuery, 'afterSourceRecordIndex' | 'limit'>,
  ): Promise<number> {
    return this.records
      .filter((event) => event.batchId === batchId)
      .filter((event) => query.level === undefined || event.level === query.level)
      .filter((event) => query.service === undefined || event.service === query.service)
      .filter((event) => query.fingerprint === undefined || event.fingerprint === query.fingerprint).length;
  }
  async deleteForBatch(): Promise<void> {}
}

class FakeAnalysisRepository implements AnalysisRepositoryPort {
  async replaceGroups(): Promise<void> {}
  async listGroups(): Promise<ErrorGroup[]> {
    return [group];
  }
  async findGroup(groupId: string): Promise<ErrorGroup | null> {
    return groupId === group.groupId ? group : null;
  }
  async saveGraph(): Promise<void> {}
  async findGraph(): Promise<CorrelationGraph | null> {
    return null;
  }
  async deleteForBatch(): Promise<void> {}
}

function createService(events = new FakeEventRepository()) {
  return {
    service: createBatchReadService({
      batches: new FakeBatchRepository(),
      events,
      analysis: new FakeAnalysisRepository(),
    }),
    events,
  };
}

describe('batch event reads', () => {
  it('uses a bounded page and returns the next source-record cursor', async () => {
    const { service, events } = createService();
    const page = await service.getEvents('batch-1', { limit: '2' });

    expect(page.items.map(({ sourceRecordIndex }) => sourceRecordIndex)).toEqual([1, 2]);
    expect(page.nextCursor).toBe('2');
    expect(page.total).toBe(3);
    expect(events.lastPageQuery?.limit).toBe(3);
  });

  it('filters group events by their fingerprint and rejects out-of-range limits', async () => {
    const { service, events } = createService();
    const page = await service.getEvents('batch-1', { groupId: group.groupId, level: 'error' });

    expect(page.items.map(({ eventId }) => eventId)).toEqual(['batch-1:1', 'batch-1:2']);
    expect(events.lastPageQuery?.fingerprint).toBe(group.fingerprint);
    await expect(service.getEvents('batch-1', { limit: '101' })).rejects.toMatchObject({
      code: 'INVALID_QUERY',
    });
  });
});
