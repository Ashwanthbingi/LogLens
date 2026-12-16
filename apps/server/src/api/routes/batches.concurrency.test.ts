import { Queue } from 'bullmq';
import type { Express } from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { CorrelationGraph } from '@loglens/contracts';
import { buildApp } from '../../app.js';
import { processBatchJob } from '../../application/batches/processBatch.js';
import type { BatchRepository } from '../../application/batches/batchPorts.js';
import { createBatchUploadService } from '../../application/batches/uploadBatch.js';
import { sha256 } from '../../domain/contentHash.js';
import { BatchModel, ensureBatchIndexes } from '../../infrastructure/batchModel.js';
import { ensureAnalysisIndexes } from '../../infrastructure/analysisModel.js';
import { MongoAnalysisRepository } from '../../infrastructure/analysisRepository.js';
import { ensureLogEventIndexes } from '../../infrastructure/logEventModel.js';
import { MongoLogEventRepository } from '../../infrastructure/logEventRepository.js';
import { BullBatchQueue } from '../../infrastructure/batchQueue.js';
import { MongoBatchRepository } from '../../infrastructure/batchRepository.js';
import { MongoIncidentRepository } from '../../infrastructure/investigationRepository.js';
import { checkMongo, connectMongo, disconnectMongo } from '../../infrastructure/mongo.js';
import { checkRedis, createRedisClient, disconnectRedis } from '../../infrastructure/redis.js';
import type { Redis } from 'ioredis';

const TEST_DB_PREFIX = 'loglens_test_';
const NORMAL_DB_NAME = 'loglens';
const RUN_SUFFIX = `${process.pid}_${Date.now().toString(36)}`;
const TEST_DB_NAME = `${TEST_DB_PREFIX}${RUN_SUFFIX}`;
const TEST_QUEUE_NAME = `loglens-batch-processing-test-${RUN_SUFFIX}`;
const TEST_MONGO_PORT = Number(process.env.LOGLENS_TEST_MONGO_PORT ?? 27017);
const TEST_REDIS_PORT = Number(process.env.LOGLENS_TEST_REDIS_PORT ?? 6379);
if (
  !Number.isInteger(TEST_MONGO_PORT) ||
  TEST_MONGO_PORT < 1 ||
  TEST_MONGO_PORT > 65535 ||
  !Number.isInteger(TEST_REDIS_PORT) ||
  TEST_REDIS_PORT < 1 ||
  TEST_REDIS_PORT > 65535
) {
  throw new Error('Integration test service ports must be valid TCP port numbers.');
}
const MONGO_URI = `mongodb://localhost:${TEST_MONGO_PORT}/${TEST_DB_NAME}`;
const REDIS_URL = `redis://localhost:${TEST_REDIS_PORT}`;

const content = Buffer.from(
  '{"timestamp":"2026-12-16T09:00:00Z","level":"info","message":"synthetic concurrent upload"}\n',
  'utf8',
);
const contentHash = sha256(content);
const workerContent = Buffer.from(
  [
    '{"timestamp":"2026-12-16T09:10:00Z","level":"ERROR","service":"payment-service","message":"Database connection refused","exception":"ConnectionRefusedError","trace_id":"trace-worker-1"}',
    '{"timestamp":"2026-12-16T09:10:01Z","level":"ERROR","service":"checkout-gateway","message":"Payment dependency returned 503","exception":"UpstreamServiceException","trace_id":"trace-worker-1"}',
  ].join('\n') + '\n',
  'utf8',
);

let app: Express;
let batchQueue: BullBatchQueue;
let inspectorQueue: Queue;
let redisClient: Redis;

async function setup() {
  redisClient = createRedisClient(REDIS_URL);
  try {
    await redisClient.connect();
  } catch (error) {
    redisClient.disconnect();
    throw new Error(
      `MongoDB/Redis are required for this live integration test. Redis connection to ${REDIS_URL} failed: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { cause: error },
    );
  }

  try {
    await connectMongo(MONGO_URI);
  } catch (error) {
    await disconnectRedis(redisClient).catch(() => undefined);
    throw new Error(
      `MongoDB connection to the isolated test URI failed: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  const connectedName = mongoose.connection.name;
  if (connectedName !== TEST_DB_NAME || !connectedName.startsWith(TEST_DB_PREFIX)) {
    throw new Error(
      `Integration test connected to unexpected database "${connectedName}"; expected "${TEST_DB_NAME}".`,
    );
  }
  if (connectedName === NORMAL_DB_NAME) {
    throw new Error('Integration test must never touch the normal "loglens" database.');
  }

  await ensureBatchIndexes();
  await ensureLogEventIndexes();
  await ensureAnalysisIndexes();

  batchQueue = new BullBatchQueue(REDIS_URL, TEST_QUEUE_NAME);
  inspectorQueue = new Queue(TEST_QUEUE_NAME, { connection: createRedisClient(REDIS_URL) });

  const batchUploadService = createBatchUploadService({
    repository: new MongoBatchRepository(),
    queue: batchQueue,
    logger: { error: () => undefined },
  });

  app = buildApp({
    corsOrigin: 'http://localhost:5173',
    logger: { error: () => undefined },
    healthChecks: { mongo: checkMongo, redis: () => checkRedis(redisClient) },
    batchUploadService,
  });
}

async function teardown() {
  try {
    if (inspectorQueue) {
      await inspectorQueue.obliterate({ force: true }).catch(() => undefined);
    }
  } finally {
    if (inspectorQueue) {
      await inspectorQueue.close().catch(() => undefined);
    }
    if (batchQueue) {
      await batchQueue.close().catch(() => undefined);
    }
  }

  if (mongoose.connection.readyState === 1 && mongoose.connection.db) {
    await mongoose.connection.db.dropDatabase().catch(() => undefined);
  }
  if (mongoose.connection.readyState === 1) {
    await mongoose.connection
      .close()
      .catch(() => disconnectMongo())
      .catch(() => undefined);
  } else {
    await disconnectMongo().catch(() => undefined);
  }
  if (redisClient) {
    await disconnectRedis(redisClient).catch(() => undefined);
  }
}

describe('POST /api/batches concurrent duplicate uploads (live MongoDB/Redis/BullMQ)', () => {
  it('returns one batch and one queued job for five concurrent identical uploads', async () => {
    await setup();
    try {
      const responses = await Promise.all(
        Array.from({ length: 5 }, () =>
          request(app)
            .post('/api/batches')
            .field('parserType', 'jsonl')
            .attach('file', content, 'concurrent-duplicate.jsonl'),
        ),
      );

      expect(responses.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 202]);

      const batchIds = new Set(responses.map((r) => r.body.batchId as string));
      expect(batchIds.size).toBe(1);
      const batchId = [...batchIds][0];
      expect(batchId).toEqual(expect.stringMatching(/^[0-9a-f]{24}$/));

      expect(responses.filter((r) => r.body.duplicate === false)).toHaveLength(1);
      expect(responses.filter((r) => r.body.duplicate === true)).toHaveLength(4);
      for (const r of responses) {
        expect(r.body.status).toBe('queued');
      }

      const indexes = await BatchModel.collection.indexes();
      expect(indexes).toContainEqual(
        expect.objectContaining({
          name: 'unique_batch_content_hash',
          unique: true,
          key: { contentHash: 1 },
        }),
      );

      expect(await BatchModel.countDocuments({ contentHash })).toBe(1);
      expect(await BatchModel.findOne({ contentHash }).lean()).toMatchObject({
        contentHash,
        status: 'queued',
      });

      const waitingJobs = await inspectorQueue.getJobs(['waiting']);
      expect(waitingJobs).toHaveLength(1);
      expect(waitingJobs[0]?.id).toBe(batchId);
      expect(waitingJobs[0]?.data).toEqual({
        batchId,
        contentBase64: content.toString('base64'),
      });
    } finally {
      await teardown();
    }
  }, 30_000);
});

describe('MongoDB-backed batch worker retry', () => {
  it('resumes after event upsert without duplicating events, groups, or graph output', async () => {
    await setup();
    try {
      const upload = await request(app)
        .post('/api/batches')
        .field('parserType', 'jsonl')
        .attach('file', workerContent, 'worker-retry.jsonl');
      expect(upload.status).toBe(202);

      const payload = {
        batchId: upload.body.batchId as string,
        contentBase64: workerContent.toString('base64'),
      };
      const batches = new MongoBatchRepository();
      const events = new MongoLogEventRepository();
      const analysis = new MongoAnalysisRepository();
      let interruptOnce = true;
      const interruptedRepository: BatchRepository = {
        create: (batch) => batches.create(batch),
        findByContentHash: (hash) => batches.findByContentHash(hash),
        findById: (batchId) => batches.findById(batchId),
        listRecent: (limit) => batches.listRecent(limit),
        deleteById: (batchId) => batches.deleteById(batchId),
        transitionStatus: (batchId, from, to, errorCode) => batches.transitionStatus(batchId, from, to, errorCode),
        setProcessingResult: async (batchId, stats, diagnostics) => {
          if (interruptOnce) {
            interruptOnce = false;
            throw new Error('simulated worker interruption after event upsert');
          }
          return batches.setProcessingResult(batchId, stats, diagnostics);
        },
      };

      await expect(processBatchJob(payload, interruptedRepository, events, analysis)).rejects.toThrow(
        'simulated worker interruption after event upsert',
      );
      expect((await batches.findById(payload.batchId))?.status).toBe('parsing');
      expect(await events.listForBatch(payload.batchId)).toHaveLength(2);

      await processBatchJob(payload, batches, events, analysis);
      const completed = await batches.findById(payload.batchId);
      expect(completed).toMatchObject({
        status: 'completed',
        stats: { acceptedEvents: 2, errorGroups: 2 },
      });
      expect(await events.listForBatch(payload.batchId)).toHaveLength(2);
      expect(await analysis.listGroups(payload.batchId)).toHaveLength(2);
      const graph = await analysis.findGraph(payload.batchId);
      expect(graph?.edges.some((edge) => edge.type === 'shares_trace')).toBe(true);

      await processBatchJob(payload, batches, events, analysis);
      expect((await batches.findById(payload.batchId))?.stats).toEqual(completed?.stats);
      expect(await events.listForBatch(payload.batchId)).toHaveLength(2);
      expect(await analysis.listGroups(payload.batchId)).toHaveLength(2);
      expect((await analysis.findGraph(payload.batchId))?.edges).toEqual(graph?.edges);
    } finally {
      await teardown();
    }
  }, 30_000);
});

describe('MongoDB correlation graph serialization', () => {
  it('returns the shared graph contract without Mongo document metadata', async () => {
    await setup();
    try {
      const graph: CorrelationGraph = {
        batchId: 'graph-batch',
        version: 1,
        algorithmVersion: 'correlation-v1',
        nodes: [{ id: 'group-1', type: 'error_group', label: 'ConnectionError (2)', groupId: 'group-1', count: 2 }],
        edges: [],
        truncated: false,
        generatedAt: '2026-12-16T12:00:00.000Z',
      };
      const repository = new MongoAnalysisRepository();
      await repository.saveGraph(graph);

      expect(await repository.findGraph(graph.batchId)).toEqual(graph);
    } finally {
      await teardown();
    }
  });
});

describe('MongoDB incident and investigation identifiers', () => {
  it('persists generated UUIDs as string identifiers', async () => {
    await setup();
    try {
      const repository = new MongoIncidentRepository();
      const incident = await repository.createIncident({
        batchId: 'batch-1',
        title: 'Synthetic incident',
        selectedGroupIds: ['group-1'],
      });
      expect(incident.incidentId).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/i));

      const run = await repository.createRun({
        incidentId: incident.incidentId,
        batchId: incident.batchId,
        targetGroupIds: incident.selectedGroupIds,
      });
      expect(run.investigationId).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/i));
      expect(run.hypotheses).toBeUndefined();
      expect(run.diagnosticChecks).toBeUndefined();
      expect((await repository.findRun(run.investigationId))?.incidentId).toBe(incident.incidentId);
    } finally {
      await teardown();
    }
  });
});
