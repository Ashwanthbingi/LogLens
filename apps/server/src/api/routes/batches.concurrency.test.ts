import { Queue } from 'bullmq';
import type { Express } from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../../app.js';
import { createBatchUploadService } from '../../application/batches/uploadBatch.js';
import { sha256 } from '../../domain/contentHash.js';
import { BatchModel, ensureBatchIndexes } from '../../infrastructure/batchModel.js';
import { BullBatchQueue } from '../../infrastructure/batchQueue.js';
import { MongoBatchRepository } from '../../infrastructure/batchRepository.js';
import { checkMongo, connectMongo, disconnectMongo } from '../../infrastructure/mongo.js';
import { checkRedis, createRedisClient, disconnectRedis } from '../../infrastructure/redis.js';
import type { Redis } from 'ioredis';

const TEST_DB_PREFIX = 'loglens_test_';
const NORMAL_DB_NAME = 'loglens';
const RUN_SUFFIX = `${process.pid}_${Date.now().toString(36)}`;
const TEST_DB_NAME = `${TEST_DB_PREFIX}${RUN_SUFFIX}`;
const TEST_QUEUE_NAME = `loglens-batch-processing-test-${RUN_SUFFIX}`;
const MONGO_URI = `mongodb://localhost:27017/${TEST_DB_NAME}`;
const REDIS_URL = 'redis://localhost:6379';

const content = Buffer.from(
  '{"timestamp":"2026-12-16T09:00:00Z","level":"info","message":"synthetic concurrent upload"}\n',
  'utf8',
);
const contentHash = sha256(content);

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
    );
  }

  try {
    await connectMongo(MONGO_URI);
  } catch (error) {
    await disconnectRedis(redisClient).catch(() => undefined);
    throw new Error(
      `MongoDB connection to the isolated test URI failed: ${
        error instanceof Error ? error.message : String(error)
      }`,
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
    await mongoose.connection.close().catch(() => disconnectMongo()).catch(() => undefined);
  } else {
    await disconnectMongo().catch(() => undefined);
  }
  if (redisClient) {
    await disconnectRedis(redisClient).catch(() => undefined);
  }
}

describe('POST /api/batches concurrent duplicate uploads (live MongoDB/Redis/BullMQ)', () => {
  it(
    'returns one batch and one queued job for five concurrent identical uploads',
    async () => {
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
    },
    30_000,
  );
});
