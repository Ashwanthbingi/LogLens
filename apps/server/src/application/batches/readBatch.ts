import {
  BatchSummarySchema,
  CorrelationGraphSchema,
  ErrorGroupListSchema,
  EventPageSchema,
  EventSummarySchema,
  LevelSchema,
  type BatchSummary,
  type CorrelationGraph,
  type EventPage,
} from '@loglens/contracts';
import { AppError } from '../../domain/appError.js';
import type { BatchRecord } from '../../domain/batch.js';
import type { AnalysisRepositoryPort, BatchRepository, EventPageQuery, LogEventRepository } from './batchPorts.js';

export interface BatchReadService {
  listRecent(): Promise<BatchSummary[]>;
  getBatch(batchId: string): Promise<BatchSummary>;
  getGroups(batchId: string): Promise<ReturnType<typeof ErrorGroupListSchema.parse>>;
  getGraph(batchId: string): Promise<CorrelationGraph>;
  getEvents(
    batchId: string,
    input: {
      cursor?: string;
      limit?: string;
      level?: string;
      service?: string;
      groupId?: string;
    },
  ): Promise<EventPage>;
  deleteBatch(batchId: string): Promise<void>;
}

function summaryFrom(batch: BatchRecord): BatchSummary {
  return BatchSummarySchema.parse({
    batchId: batch.batchId,
    status: batch.status,
    parserType: batch.parserType,
    byteLength: batch.byteLength,
    stats: batch.stats,
    diagnostics: batch.diagnostics,
    ...(batch.errorCode ? { errorCode: batch.errorCode } : {}),
    createdAt: (batch.createdAt ?? new Date(0)).toISOString(),
  });
}

function parsePageInput(input: {
  cursor?: string;
  limit?: string;
  level?: string;
  service?: string;
  groupId?: string;
}): Omit<EventPageQuery, 'fingerprint'> & { groupId?: string } {
  const limitValue = input.limit === undefined ? 50 : Number(input.limit);
  if (!Number.isInteger(limitValue) || limitValue < 1 || limitValue > 100) {
    throw new AppError(400, 'INVALID_QUERY', 'Event limit must be an integer from 1 to 100.');
  }
  let afterSourceRecordIndex: number | undefined;
  if (input.cursor !== undefined) {
    afterSourceRecordIndex = Number(input.cursor);
    if (!Number.isSafeInteger(afterSourceRecordIndex) || afterSourceRecordIndex < 1) {
      throw new AppError(400, 'INVALID_CURSOR', 'The event cursor is invalid.');
    }
  }
  let level: EventPageQuery['level'];
  if (input.level !== undefined) {
    const parsedLevel = LevelSchema.safeParse(input.level.toUpperCase());
    if (!parsedLevel.success) throw new AppError(400, 'INVALID_LEVEL', 'The event level filter is invalid.');
    level = parsedLevel.data;
  }
  if (input.service !== undefined && (input.service.length > 100 || input.service.trim().length === 0)) {
    throw new AppError(400, 'INVALID_SERVICE', 'The service filter is invalid.');
  }
  if (input.groupId !== undefined && (input.groupId.length > 160 || input.groupId.trim().length === 0)) {
    throw new AppError(400, 'INVALID_GROUP_ID', 'The group filter is invalid.');
  }
  return {
    limit: limitValue,
    ...(afterSourceRecordIndex === undefined ? {} : { afterSourceRecordIndex }),
    ...(level === undefined ? {} : { level }),
    ...(input.service === undefined ? {} : { service: input.service.trim() }),
    ...(input.groupId === undefined ? {} : { groupId: input.groupId }),
  };
}

export function createBatchReadService(dependencies: {
  batches: BatchRepository;
  events: LogEventRepository;
  analysis: AnalysisRepositoryPort;
  deleteIncidentData?: (batchId: string) => Promise<void>;
}): BatchReadService {
  async function requireBatch(batchId: string) {
    const batch = await dependencies.batches.findById(batchId);
    if (!batch) throw new AppError(404, 'BATCH_NOT_FOUND', 'Batch was not found.');
    return batch;
  }

  return {
    async listRecent() {
      const batches = await dependencies.batches.listRecent(50);
      return batches.map((batch) => summaryFrom(batch));
    },
    async getBatch(batchId) {
      return summaryFrom(await requireBatch(batchId));
    },
    async getGroups(batchId) {
      await requireBatch(batchId);
      return ErrorGroupListSchema.parse({
        batchId,
        items: await dependencies.analysis.listGroups(batchId),
      });
    },
    async getGraph(batchId) {
      await requireBatch(batchId);
      const graph = await dependencies.analysis.findGraph(batchId);
      if (!graph) throw new AppError(409, 'ANALYSIS_NOT_READY', 'Batch analysis is not ready yet.');
      return CorrelationGraphSchema.parse(graph);
    },
    async getEvents(batchId, input) {
      await requireBatch(batchId);
      const parsed = parsePageInput(input);
      let fingerprint: string | undefined;
      if (parsed.groupId) {
        const group = await dependencies.analysis.findGroup(parsed.groupId);
        if (!group || group.batchId !== batchId) {
          throw new AppError(404, 'ERROR_GROUP_NOT_FOUND', 'Error group was not found.');
        }
        fingerprint = group.fingerprint;
      }
      const query: EventPageQuery = {
        limit: parsed.limit + 1,
        ...(parsed.afterSourceRecordIndex === undefined
          ? {}
          : { afterSourceRecordIndex: parsed.afterSourceRecordIndex }),
        ...(parsed.level === undefined ? {} : { level: parsed.level }),
        ...(parsed.service === undefined ? {} : { service: parsed.service }),
        ...(fingerprint === undefined ? {} : { fingerprint }),
      };
      const [records, total, groups] = await Promise.all([
        dependencies.events.findPage(batchId, query),
        dependencies.events.countForBatch(batchId, {
          ...(parsed.level === undefined ? {} : { level: parsed.level }),
          ...(parsed.service === undefined ? {} : { service: parsed.service }),
          ...(fingerprint === undefined ? {} : { fingerprint }),
        }),
        dependencies.analysis.listGroups(batchId),
      ]);
      const hasMore = records.length > parsed.limit;
      const pageRecords = hasMore ? records.slice(0, parsed.limit) : records;
      const groupByFingerprint = new Map(groups.map((group) => [group.fingerprint, group.groupId]));
      const items = pageRecords.map((record) =>
        EventSummarySchema.parse({
          eventId: record.eventKey,
          sourceRecordIndex: record.sourceRecordIndex,
          ...(record.sourceLineStart === undefined ? {} : { sourceLineStart: record.sourceLineStart }),
          ...(record.sourceLineEnd === undefined ? {} : { sourceLineEnd: record.sourceLineEnd }),
          timestamp: record.timestamp?.toISOString() ?? null,
          timestampStatus: record.timestampStatus,
          eventType: record.eventType,
          level: record.level,
          service: record.service,
          logger: record.logger,
          message: record.message,
          ...(record.traceId === undefined ? {} : { traceId: record.traceId }),
          ...(record.spanId === undefined ? {} : { spanId: record.spanId }),
          ...(record.exceptionType === undefined ? {} : { exceptionType: record.exceptionType }),
          stackFrames: record.stackFrames,
          ...(record.fingerprint === undefined ? {} : { fingerprint: record.fingerprint }),
          ...(record.fingerprint === undefined || !groupByFingerprint.has(record.fingerprint)
            ? {}
            : { errorGroupId: groupByFingerprint.get(record.fingerprint) }),
        }),
      );
      return EventPageSchema.parse({
        batchId,
        items,
        ...(hasMore && pageRecords.at(-1) ? { nextCursor: String(pageRecords.at(-1)?.sourceRecordIndex) } : {}),
        total,
      });
    },
    async deleteBatch(batchId) {
      await requireBatch(batchId);
      await Promise.all([
        dependencies.events.deleteForBatch(batchId),
        dependencies.analysis.deleteForBatch(batchId),
        dependencies.deleteIncidentData?.(batchId) ?? Promise.resolve(),
      ]);
      const deleted = await dependencies.batches.deleteById(batchId);
      if (!deleted) throw new AppError(404, 'BATCH_NOT_FOUND', 'Batch was not found.');
    },
  };
}
