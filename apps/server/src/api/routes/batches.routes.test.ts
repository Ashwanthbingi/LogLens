import type { BatchStatus, DeploymentMarker, LogEvent, ParserType } from '@loglens/contracts';
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../app.js';
import { createBatchUploadService } from '../../application/batches/uploadBatch.js';
import { processBatchJob } from '../../application/batches/processBatch.js';
import type { BatchDiagnostic, BatchRecord, BatchStats, NewBatchRecord } from '../../domain/batch.js';
import { canTransitionBatchStatus } from '../../domain/batchStatus.js';
import type {
  AnalysisRepositoryPort,
  BatchQueuePayload,
  BatchQueuePort,
  BatchRepository,
  LogEventRepository,
} from '../../application/batches/batchPorts.js';

const jsonl = Buffer.from('{"timestamp":"2026-12-16T09:00:00Z","message":"started"}\n');
const validMarkers: DeploymentMarker[] = [
  { service: 'api', version: '2.0.0', deployedAt: '2026-12-16T09:00:00Z', note: 'release' },
];

class DuplicateKeyError extends Error {
  readonly code = 11000;
}

class FakeBatchRepository implements BatchRepository {
  readonly byHash = new Map<string, BatchRecord>();
  readonly byId = new Map<string, BatchRecord>();
  private nextId = 0;

  async create(batch: NewBatchRecord): Promise<BatchRecord> {
    if (this.byHash.has(batch.contentHash)) {
      throw new DuplicateKeyError();
    }

    const record: BatchRecord = { ...batch, batchId: `batch-${++this.nextId}` };
    this.byHash.set(record.contentHash, record);
    this.byId.set(record.batchId, record);
    return record;
  }

  async findByContentHash(contentHash: string): Promise<BatchRecord | null> {
    return this.byHash.get(contentHash) ?? null;
  }

  async findById(batchId: string): Promise<BatchRecord | null> {
    return this.byId.get(batchId) ?? null;
  }
  async listRecent(): Promise<BatchRecord[]> {
    return [...this.byId.values()];
  }
  async deleteById(batchId: string): Promise<boolean> {
    const batch = this.byId.get(batchId);
    if (!batch) return false;
    this.byId.delete(batchId);
    this.byHash.delete(batch.contentHash);
    return true;
  }

  async transitionStatus(
    batchId: string,
    expectedFrom: BatchStatus,
    to: BatchStatus,
    errorCode?: string,
  ): Promise<boolean> {
    const batch = this.byId.get(batchId);
    if (!batch || batch.status !== expectedFrom || !canTransitionBatchStatus(expectedFrom, to)) {
      return false;
    }
    batch.status = to;
    if (errorCode) {
      batch.errorCode = errorCode;
    }
    return true;
  }

  async setProcessingResult(batchId: string, stats: BatchStats, diagnostics: BatchDiagnostic[]): Promise<boolean> {
    const batch = this.byId.get(batchId);
    if (!batch || (batch.status !== 'parsing' && batch.status !== 'correlating')) {
      return false;
    }
    batch.stats = stats;
    batch.diagnostics = diagnostics;
    return true;
  }
}

class FakeAnalysisRepository implements AnalysisRepositoryPort {
  async replaceGroups(): Promise<void> {}
  async listGroups(): Promise<[]> {
    return [];
  }
  async findGroup(): Promise<null> {
    return null;
  }
  async saveGraph(): Promise<void> {}
  async findGraph(): Promise<null> {
    return null;
  }
  async deleteForBatch(): Promise<void> {}
}

class FakeLogEventRepository implements LogEventRepository {
  readonly events = new Map<string, LogEvent>();

  async upsertMany(events: readonly LogEvent[]): Promise<void> {
    for (const event of events) {
      this.events.set(event.eventKey, event);
    }
  }
  async listForBatch(batchId: string): Promise<LogEvent[]> {
    return [...this.events.values()].filter((event) => event.batchId === batchId);
  }
  async findPage(): Promise<LogEvent[]> {
    return [];
  }
  async countForBatch(): Promise<number> {
    return this.events.size;
  }
  async deleteForBatch(batchId: string): Promise<void> {
    for (const [key, event] of this.events) if (event.batchId === batchId) this.events.delete(key);
  }
}

class FakeBatchQueue implements BatchQueuePort {
  readonly jobs: BatchQueuePayload[] = [];
  fail = false;

  async enqueue(payload: BatchQueuePayload): Promise<void> {
    if (this.fail) {
      throw new Error('private redis transport details');
    }
    this.jobs.push(payload);
  }

  async close(): Promise<void> {}
}

function createTestApp() {
  const repository = new FakeBatchRepository();
  const queue = new FakeBatchQueue();
  const logger = { error: vi.fn() };
  const batchUploadService = createBatchUploadService({ repository, queue, logger });
  const app = buildApp({
    corsOrigin: 'http://localhost:5173',
    logger,
    healthChecks: { mongo: async () => undefined, redis: async () => undefined },
    batchUploadService,
  });
  return { app, repository, queue, logger };
}

function upload(app: Express, content = jsonl, filename = 'tiny.jsonl', parserType: ParserType = 'jsonl') {
  return request(app).post('/api/batches').field('parserType', parserType).attach('file', content, filename);
}

function expectSafeError(response: Response, status: number, code: string): void {
  expect(response.status).toBe(status);
  expect(response.body).toEqual({
    error: {
      code,
      message: expect.any(String),
      requestId: expect.any(String),
      details: [],
    },
  });
  expect(response.headers['x-request-id']).toBe(response.body.error.requestId);
}

describe('POST /api/batches', () => {
  it('creates and queues a valid upload', async () => {
    const { app, queue } = createTestApp();

    const response = await upload(app).field('deploymentMarkers', JSON.stringify(validMarkers));

    expect(response.status).toBe(202);
    expect(response.body).toEqual({
      batchId: 'batch-1',
      status: 'queued',
      duplicate: false,
    });
    expect(queue.jobs).toEqual([{ batchId: 'batch-1', contentBase64: jsonl.toString('base64') }]);
  });

  it('returns the original batch as a duplicate without enqueuing again', async () => {
    const { app, queue } = createTestApp();

    const first = await upload(app);
    const duplicate = await upload(app);

    expect(first.status).toBe(202);
    expect(duplicate.status).toBe(200);
    expect(duplicate.body).toEqual({
      batchId: 'batch-1',
      status: 'queued',
      duplicate: true,
    });
    expect(queue.jobs).toHaveLength(1);
  });

  it('deduplicates concurrent uploads and enqueues only one job', async () => {
    const { app, queue, repository } = createTestApp();

    const [first, second] = await Promise.all([upload(app), upload(app)]);

    expect([first.status, second.status].sort()).toEqual([200, 202]);
    expect(first.body.batchId).toBe(second.body.batchId);
    expect(repository.byId.size).toBe(1);
    expect(queue.jobs).toHaveLength(1);
  });

  it('rejects uploads larger than 5 MB with a safe 413 error', async () => {
    const { app } = createTestApp();

    const response = await upload(app, Buffer.alloc(5 * 1024 * 1024 + 1), 'large.jsonl');

    expectSafeError(response, 413, 'UPLOAD_TOO_LARGE');
  });

  it('rejects unsupported parser types with 415', async () => {
    const { app } = createTestApp();
    const response = await request(app)
      .post('/api/batches')
      .field('parserType', 'xml')
      .attach('file', jsonl, 'tiny.jsonl');

    expectSafeError(response, 415, 'UNSUPPORTED_PARSER');
  });

  it('rejects invalid file content with 422', async () => {
    const { app } = createTestApp();

    const response = await upload(app, Buffer.from('not json\n'), 'bad.jsonl');

    expectSafeError(response, 422, 'INVALID_FILE_CONTENT');
  });

  it('rejects malformed deployment marker metadata with 400', async () => {
    const { app } = createTestApp();
    const invalidMarkers = [{ ...validMarkers[0], unexpected: 'field' }];
    const response = await upload(app).field('deploymentMarkers', JSON.stringify(invalidMarkers));

    expectSafeError(response, 400, 'INVALID_DEPLOYMENT_MARKERS');
  });

  it('redacts deployment marker fields before storing the batch', async () => {
    const { app, repository } = createTestApp();
    const markers = [
      {
        service: 'api',
        version: 'sk-test-secret',
        deployedAt: '2026-12-16T09:00:00Z',
        note: 'owner=person@example.test',
      },
    ];

    const response = await upload(app).field('deploymentMarkers', JSON.stringify(markers));

    expect(response.status).toBe(202);
    expect([...repository.byId.values()][0]).toMatchObject({
      deploymentMarkers: [
        {
          service: 'api',
          version: '[REDACTED]',
          note: 'owner=[REDACTED]',
        },
      ],
      deploymentMarkerRedactedFields: 2,
    });
    expect(JSON.stringify([...repository.byId.values()])).not.toContain('sk-test-secret');
    expect(JSON.stringify([...repository.byId.values()])).not.toContain('person@example.test');
  });

  it('marks a newly created batch failed and returns 503 when enqueueing fails', async () => {
    const { app, queue, repository } = createTestApp();
    queue.fail = true;

    const response = await upload(app);

    expectSafeError(response, 503, 'QUEUE_UNAVAILABLE');
    expect([...repository.byId.values()][0]).toMatchObject({
      status: 'failed',
      errorCode: 'QUEUE_UNAVAILABLE',
    });
    expect(response.text).not.toContain('private redis transport details');
  });

  it('requires a file', async () => {
    const { app } = createTestApp();

    const response = await request(app).post('/api/batches').field('parserType', 'jsonl');

    expectSafeError(response, 400, 'FILE_REQUIRED');
  });

  it('accepts a documented plaintext header', async () => {
    const { app } = createTestApp();
    const plaintext = Buffer.from('2026-12-16T09:00:00Z INFO [api] com.loglens.server - service started\n');

    const response = await upload(app, plaintext, 'tiny.log', 'plaintext');

    expect(response.status).toBe(202);
    expect(response.body).toEqual({
      batchId: 'batch-1',
      status: 'queued',
      duplicate: false,
    });
  });

  it('accepts a documented plaintext header with a +05:30 timestamp', async () => {
    const { app } = createTestApp();
    const plaintext = Buffer.from('2026-12-16T09:00:00+05:30 INFO [worker] com.loglens.worker - service started\n');

    const response = await upload(app, plaintext, 'tiny.log', 'plaintext');

    expect(response.status).toBe(202);
    expect(response.body).toEqual({
      batchId: 'batch-1',
      status: 'queued',
      duplicate: false,
    });
  });

  it('rejects a plaintext header missing the bracketed service', async () => {
    const { app } = createTestApp();
    const plaintext = Buffer.from('2026-12-16T09:00:00Z INFO com.loglens.server - service started\n');

    const response = await upload(app, plaintext, 'tiny.log', 'plaintext');

    expectSafeError(response, 422, 'INVALID_FILE_CONTENT');
  });

  it('rejects plaintext headers without a bracketed service or a message', async () => {
    const { app } = createTestApp();
    const plaintext = Buffer.from('2026-12-16T09:00:00Z INFO [   ] com.loglens.server - empty service\n');

    const response = await upload(app, plaintext, 'tiny.log', 'plaintext');

    expectSafeError(response, 422, 'INVALID_FILE_CONTENT');
  });

  it('rejects indented plaintext headers', async () => {
    const { app } = createTestApp();
    const plaintext = Buffer.from('  2026-12-16T09:00:00Z INFO [api] com.loglens.server - started\n');

    const response = await upload(app, plaintext, 'tiny.log', 'plaintext');

    expectSafeError(response, 422, 'INVALID_FILE_CONTENT');
  });

  it('rejects plaintext headers with an invalid month', async () => {
    const { app } = createTestApp();
    const plaintext = Buffer.from('2026-13-16T09:00:00Z INFO [api] com.loglens.server - started\n');

    const response = await upload(app, plaintext, 'tiny.log', 'plaintext');

    expectSafeError(response, 422, 'INVALID_FILE_CONTENT');
  });

  it('rejects plaintext headers with an invalid hour', async () => {
    const { app } = createTestApp();
    const plaintext = Buffer.from('2026-12-16T25:00:00Z INFO [api] com.loglens.server - started\n');

    const response = await upload(app, plaintext, 'tiny.log', 'plaintext');

    expectSafeError(response, 422, 'INVALID_FILE_CONTENT');
  });

  it('rejects plaintext headers with an invalid day', async () => {
    const { app } = createTestApp();
    const plaintext = Buffer.from('2026-02-29T09:00:00Z INFO [api] com.loglens.server - started\n');

    const response = await upload(app, plaintext, 'tiny.log', 'plaintext');

    expectSafeError(response, 422, 'INVALID_FILE_CONTENT');
  });

  it('rejects plaintext headers with an invalid timezone offset', async () => {
    const { app } = createTestApp();
    const plaintext = Buffer.from('2026-12-16T09:00:00+99:99 INFO [api] com.loglens.server - started\n');

    const response = await upload(app, plaintext, 'tiny.log', 'plaintext');

    expectSafeError(response, 422, 'INVALID_FILE_CONTENT');
  });

  it('rejects extensions not supported by the selected parser', async () => {
    const { app } = createTestApp();

    const response = await upload(app, jsonl, 'tiny.csv');

    expectSafeError(response, 415, 'UNSUPPORTED_FILE_TYPE');
  });

  it('processes a batch and does not duplicate events on repeated delivery', async () => {
    const { app, queue, repository } = createTestApp();
    const eventRepository = new FakeLogEventRepository();
    await upload(app);
    const job = queue.jobs[0];
    if (!job) {
      throw new Error('Expected the batch upload to enqueue a job.');
    }
    const analysis = new FakeAnalysisRepository();
    await processBatchJob(job, repository, eventRepository, analysis);
    await processBatchJob(job, repository, eventRepository, analysis);

    expect((await repository.findById(job.batchId))?.status).toBe('completed');
    expect(eventRepository.events.size).toBe(1);
  });

  it('does not transition a terminal batch again', async () => {
    const { app, queue, repository } = createTestApp();
    await upload(app);
    const job = queue.jobs[0];
    if (!job) {
      throw new Error('Expected the batch upload to enqueue a job.');
    }
    const batch = repository.byId.get(job.batchId);
    if (!batch) {
      throw new Error('Expected the batch record to exist.');
    }
    batch.status = 'failed';
    const transitionStatus = vi.spyOn(repository, 'transitionStatus');

    await processBatchJob(job, repository, new FakeLogEventRepository(), new FakeAnalysisRepository());

    expect((await repository.findById(job.batchId))?.status).toBe('failed');
    expect(transitionStatus).not.toHaveBeenCalled();
  });
});
