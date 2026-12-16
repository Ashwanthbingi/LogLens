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
}
