import type { LogEvent } from '@loglens/contracts';
import type { LogEventRepository } from '../application/batches/batchPorts.js';
import { LogEventModel } from './logEventModel.js';

const WRITE_CHUNK_SIZE = 1000;

type EventChunkWriter = (events: LogEvent[]) => Promise<void>;

async function writeEventChunk(events: LogEvent[]): Promise<void> {
  const operations = events.map((event) => ({
    updateOne: {
      filter: { batchId: event.batchId, eventKey: event.eventKey },
      update: { $set: event },
      upsert: true,
    },
  }));
  await LogEventModel.bulkWrite(operations, { ordered: false });
}

export class MongoLogEventRepository implements LogEventRepository {
  constructor(private readonly writeChunk: EventChunkWriter = writeEventChunk) {}

  async upsertMany(events: readonly LogEvent[]): Promise<void> {
    for (let offset = 0; offset < events.length; offset += WRITE_CHUNK_SIZE) {
      await this.writeChunk(events.slice(offset, offset + WRITE_CHUNK_SIZE));
    }
  }

  async listForBatch(batchId: string): Promise<LogEvent[]> {
    const records = await LogEventModel.find({ batchId }).sort({ sourceRecordIndex: 1 }).lean().exec();
    return records.map((record) => ({
      batchId: record.batchId,
      eventKey: record.eventKey,
      eventType: record.eventType,
      sourceRecordIndex: record.sourceRecordIndex,
      ...(record.sourceLineStart === undefined ? {} : { sourceLineStart: record.sourceLineStart }),
      ...(record.sourceLineEnd === undefined ? {} : { sourceLineEnd: record.sourceLineEnd }),
      timestamp: record.timestamp,
      timestampStatus: record.timestampStatus,
      level: record.level,
      service: record.service,
      logger: record.logger,
      message: record.message,
      ...(record.traceId === undefined ? {} : { traceId: record.traceId }),
      ...(record.spanId === undefined ? {} : { spanId: record.spanId }),
      ...(record.exceptionType === undefined ? {} : { exceptionType: record.exceptionType }),
      ...(record.exceptionMessage === undefined ? {} : { exceptionMessage: record.exceptionMessage }),
      stackFrames: record.stackFrames,
      ...(record.fingerprint === undefined ? {} : { fingerprint: record.fingerprint }),
      ...(record.fingerprintVersion === undefined ? {} : { fingerprintVersion: record.fingerprintVersion }),
    }));
  }

  async findPage(
    batchId: string,
    query: {
      afterSourceRecordIndex?: number;
      limit: number;
      level?: LogEvent['level'];
      service?: string;
      fingerprint?: string;
    },
  ): Promise<LogEvent[]> {
    const filter: Record<string, unknown> = { batchId };
    if (query.afterSourceRecordIndex !== undefined) {
      filter.sourceRecordIndex = { $gt: query.afterSourceRecordIndex };
    }
    if (query.level) filter.level = query.level;
    if (query.service) filter.service = query.service;
    if (query.fingerprint) filter.fingerprint = query.fingerprint;
    const records = await LogEventModel.find(filter).sort({ sourceRecordIndex: 1 }).limit(query.limit).lean().exec();
    return records.map((record) => ({
      batchId: record.batchId,
      eventKey: record.eventKey,
      eventType: record.eventType,
      sourceRecordIndex: record.sourceRecordIndex,
      ...(record.sourceLineStart === undefined ? {} : { sourceLineStart: record.sourceLineStart }),
      ...(record.sourceLineEnd === undefined ? {} : { sourceLineEnd: record.sourceLineEnd }),
      timestamp: record.timestamp,
      timestampStatus: record.timestampStatus,
      level: record.level,
      service: record.service,
      logger: record.logger,
      message: record.message,
      ...(record.traceId === undefined ? {} : { traceId: record.traceId }),
      ...(record.spanId === undefined ? {} : { spanId: record.spanId }),
      ...(record.exceptionType === undefined ? {} : { exceptionType: record.exceptionType }),
      ...(record.exceptionMessage === undefined ? {} : { exceptionMessage: record.exceptionMessage }),
      stackFrames: record.stackFrames,
      ...(record.fingerprint === undefined ? {} : { fingerprint: record.fingerprint }),
      ...(record.fingerprintVersion === undefined ? {} : { fingerprintVersion: record.fingerprintVersion }),
    }));
  }

  async countForBatch(
    batchId: string,
    query: { level?: LogEvent['level']; service?: string; fingerprint?: string },
  ): Promise<number> {
    return LogEventModel.countDocuments({
      batchId,
      ...(query.level ? { level: query.level } : {}),
      ...(query.service ? { service: query.service } : {}),
      ...(query.fingerprint ? { fingerprint: query.fingerprint } : {}),
    }).exec();
  }

  async deleteForBatch(batchId: string): Promise<void> {
    await LogEventModel.deleteMany({ batchId }).exec();
  }
}
