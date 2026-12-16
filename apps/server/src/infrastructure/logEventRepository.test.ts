import type { LogEvent } from '@loglens/contracts';
import { describe, expect, it } from 'vitest';
import { LogEventModel } from './logEventModel.js';
import { MongoLogEventRepository } from './logEventRepository.js';

function event(index: number): LogEvent {
  return {
    batchId: 'batch-1',
    eventKey: `batch-1:${index}`,
    eventType: 'log',
    sourceRecordIndex: index,
    sourceLineStart: index,
    sourceLineEnd: index,
    timestamp: new Date('2026-12-16T09:00:00Z'),
    timestampStatus: 'valid',
    level: 'INFO',
    service: 'api',
    logger: 'LogLens.Api',
    message: 'synthetic event',
    stackFrames: [],
  };
}

describe('MongoLogEventRepository', () => {
  it('declares a unique batch and event key index', () => {
    expect(LogEventModel.schema.indexes()).toContainEqual([
      { batchId: 1, eventKey: 1 },
      { unique: true, name: 'unique_batch_event_key' },
    ]);
  });

  it('writes bulk-upsert chunks of at most 1,000 events', async () => {
    const chunkSizes: number[] = [];
    const repository = new MongoLogEventRepository(async (events) => {
      chunkSizes.push(events.length);
    });

    await repository.upsertMany(Array.from({ length: 2501 }, (_, index) => event(index + 1)));

    expect(chunkSizes).toEqual([1000, 1000, 501]);
  });

  it('does not make a write for an empty batch', async () => {
    const chunkSizes: number[] = [];
    const repository = new MongoLogEventRepository(async (events) => {
      chunkSizes.push(events.length);
    });

    await repository.upsertMany([]);

    expect(chunkSizes).toEqual([]);
  });
});
