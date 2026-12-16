import type { BatchStatus, DeploymentMarker, LogEvent } from '@loglens/contracts';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type {
  BatchQueuePayload,
  BatchRepository,
  LogEventRepository,
} from './batchPorts.js';
import { processBatchJob } from './processBatch.js';
import type { BatchDiagnostic, BatchRecord, BatchStats, NewBatchRecord } from '../../domain/batch.js';
import { canTransitionBatchStatus } from '../../domain/batchStatus.js';
import { sha256 } from '../../domain/contentHash.js';

const validJsonl = readFileSync(new URL('../../../test/fixtures/valid.jsonl', import.meta.url));

const marker: DeploymentMarker = {
  service: 'api',
  version: '2.1.0',
  deployedAt: '2026-12-16T08:30:00Z',
  note: 'release',
};

class FakeBatchRepository implements BatchRepository {
  readonly batch: BatchRecord;
  processingResultCalls = 0;

  constructor(content: Buffer, deploymentMarkers: DeploymentMarker[] = []) {
    this.batch = {
      batchId: 'batch-1',
      contentHash: sha256(content),
      parserType: 'jsonl',
      status: 'queued',
      byteLength: content.length,
      deploymentMarkers,
      deploymentMarkerRedactedFields: 0,
      stats: {
        totalLines: 0,
        acceptedEvents: 0,
        malformedRecords: 0,
        redactedFields: 0,
        deploymentMarkerCount: 0,
      },
      diagnostics: [],
    };
  }

  async create(batch: NewBatchRecord): Promise<BatchRecord> {
    return { ...batch, batchId: this.batch.batchId };
  }

  async findByContentHash(contentHash: string): Promise<BatchRecord | null> {
    return this.batch.contentHash === contentHash ? this.batch : null;
  }

  async findById(batchId: string): Promise<BatchRecord | null> {
    return batchId === this.batch.batchId ? this.batch : null;
  }

  async transitionStatus(
    batchId: string,
    expectedFrom: BatchStatus,
    to: BatchStatus,
    errorCode?: string,
  ): Promise<boolean> {
    if (
      batchId !== this.batch.batchId ||
      this.batch.status !== expectedFrom ||
      !canTransitionBatchStatus(expectedFrom, to)
    ) {
      return false;
    }
    this.batch.status = to;
    if (errorCode !== undefined) {
      this.batch.errorCode = errorCode;
    }
    return true;
  }

  async setProcessingResult(
    batchId: string,
    stats: BatchStats,
    diagnostics: BatchDiagnostic[],
  ): Promise<boolean> {
    if (batchId !== this.batch.batchId || this.batch.status !== 'parsing') {
      return false;
    }
    this.batch.stats = stats;
    this.batch.diagnostics = diagnostics;
    this.processingResultCalls += 1;
    return true;
  }
}

class FakeLogEventRepository implements LogEventRepository {
  readonly events = new Map<string, LogEvent>();
  failAfterWriteOnce = false;
  upsertCalls = 0;

  async upsertMany(events: readonly LogEvent[]): Promise<void> {
    this.upsertCalls += 1;
    for (const event of events) {
      this.events.set(event.eventKey, event);
    }
    if (this.failAfterWriteOnce) {
      this.failAfterWriteOnce = false;
      throw new Error('simulated interruption after upsert');
    }
  }
}

function jobFor(content: Buffer): BatchQueuePayload {
  return { batchId: 'batch-1', contentBase64: content.toString('base64') };
}

describe('processBatchJob', () => {
  it('persists normalized logs and stable deployment events with separate stats', async () => {
    const repository = new FakeBatchRepository(validJsonl, [marker]);
    const eventRepository = new FakeLogEventRepository();

    await processBatchJob(jobFor(validJsonl), repository, eventRepository);

    expect(repository.batch.status).toBe('completed');
    expect(repository.batch.stats).toEqual({
      totalLines: 1,
      acceptedEvents: 1,
      malformedRecords: 0,
      redactedFields: 0,
      deploymentMarkerCount: 1,
    });
    expect(eventRepository.events.size).toBe(2);
    expect(eventRepository.events.get('batch-1:1')).toMatchObject({
      eventType: 'log',
      sourceLineStart: 1,
      sourceLineEnd: 1,
    });
    expect(eventRepository.events.get('batch-1:d:0')).toMatchObject({
      eventType: 'deployment',
      eventKey: 'batch-1:d:0',
      sourceRecordIndex: 1_000_000,
      level: 'INFO',
      service: 'api',
    });
    expect(eventRepository.events.get('batch-1:d:0')).not.toHaveProperty('sourceLineStart');
  });

  it('marks a batch partial when valid events and malformed rows coexist', async () => {
    const content = Buffer.concat([validJsonl, Buffer.from('not-json\n')]);
    const repository = new FakeBatchRepository(content);
    const eventRepository = new FakeLogEventRepository();

    await processBatchJob(jobFor(content), repository, eventRepository);

    expect(repository.batch.status).toBe('partial');
    expect(repository.batch.stats).toMatchObject({
      totalLines: 2,
      acceptedEvents: 1,
      malformedRecords: 1,
    });
    expect(repository.batch.diagnostics).toEqual([{ sourceLine: 2, code: 'INVALID_JSON' }]);
  });

  it('fails with NO_VALID_EVENTS when all records are malformed', async () => {
    const content = Buffer.from('not-json\n[]\n');
    const repository = new FakeBatchRepository(content);
    const eventRepository = new FakeLogEventRepository();

    await processBatchJob(jobFor(content), repository, eventRepository);

    expect(repository.batch.status).toBe('failed');
    expect(repository.batch.errorCode).toBe('NO_VALID_EVENTS');
    expect(repository.batch.stats.acceptedEvents).toBe(0);
    expect(eventRepository.events.size).toBe(0);
  });

  it('resumes parsing after an interrupted upsert without duplicating events or stats', async () => {
    const repository = new FakeBatchRepository(validJsonl);
    const eventRepository = new FakeLogEventRepository();
    eventRepository.failAfterWriteOnce = true;

    await expect(processBatchJob(jobFor(validJsonl), repository, eventRepository)).rejects.toThrow(
      'simulated interruption after upsert',
    );
    expect(repository.batch.status).toBe('parsing');
    expect(eventRepository.events.size).toBe(1);
    expect(repository.processingResultCalls).toBe(0);

    await processBatchJob(jobFor(validJsonl), repository, eventRepository);

    expect(repository.batch.status).toBe('completed');
    expect(eventRepository.events.size).toBe(1);
    expect(eventRepository.upsertCalls).toBe(2);
    expect(repository.processingResultCalls).toBe(1);
  });

  it('persists only sanitized event text', async () => {
    const secrets = readFileSync(new URL('../../../test/fixtures/secrets.jsonl', import.meta.url));
    const repository = new FakeBatchRepository(secrets);
    const eventRepository = new FakeLogEventRepository();

    await processBatchJob(jobFor(secrets), repository, eventRepository);

    const persisted = JSON.stringify([...eventRepository.events.values()]);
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
    expect(repository.batch.stats.redactedFields).toBeGreaterThan(0);
  });

  it('stores redaction counts for deployment marker fields', async () => {
    const repository = new FakeBatchRepository(validJsonl, [
      { ...marker, version: '[REDACTED]', note: 'release [REDACTED]' },
    ]);
    repository.batch.deploymentMarkerRedactedFields = 2;
    const eventRepository = new FakeLogEventRepository();

    await processBatchJob(jobFor(validJsonl), repository, eventRepository);

    expect(repository.batch.stats.redactedFields).toBe(2);
  });
});
