import type { BatchStatus, CorrelationGraph, ErrorGroup, Level } from '@loglens/contracts';
import type { LogEvent } from '@loglens/contracts';
import type { BatchRecord, NewBatchRecord } from '../../domain/batch.js';
import type { BatchDiagnostic, BatchStats } from '../../domain/batch.js';
import type { ErrorGroupRecord } from '../../fingerprinting/fingerprint.js';

export interface BatchRepository {
  create(batch: NewBatchRecord): Promise<BatchRecord>;
  findByContentHash(contentHash: string): Promise<BatchRecord | null>;
  findById(batchId: string): Promise<BatchRecord | null>;
  listRecent(limit: number): Promise<BatchRecord[]>;
  deleteById(batchId: string): Promise<boolean>;
  transitionStatus(batchId: string, expectedFrom: BatchStatus, to: BatchStatus, errorCode?: string): Promise<boolean>;
  setProcessingResult(batchId: string, stats: BatchStats, diagnostics: BatchDiagnostic[]): Promise<boolean>;
}

export interface LogEventRepository {
  upsertMany(events: readonly LogEvent[]): Promise<void>;
  listForBatch(batchId: string): Promise<LogEvent[]>;
  findPage(batchId: string, query: EventPageQuery): Promise<LogEvent[]>;
  countForBatch(batchId: string, query: Omit<EventPageQuery, 'afterSourceRecordIndex' | 'limit'>): Promise<number>;
  deleteForBatch(batchId: string): Promise<void>;
}

export interface EventPageQuery {
  afterSourceRecordIndex?: number;
  limit: number;
  level?: Level;
  service?: string;
  fingerprint?: string;
}

export interface AnalysisRepositoryPort {
  replaceGroups(batchId: string, groups: readonly ErrorGroupRecord[]): Promise<void>;
  listGroups(batchId: string): Promise<ErrorGroup[]>;
  findGroup(groupId: string): Promise<ErrorGroup | null>;
  saveGraph(graph: CorrelationGraph): Promise<void>;
  findGraph(batchId: string): Promise<CorrelationGraph | null>;
  deleteForBatch(batchId: string): Promise<void>;
}

export interface BatchQueuePayload {
  batchId: string;
  contentBase64: string;
}

export interface BatchQueuePort {
  enqueue(payload: BatchQueuePayload): Promise<void>;
  close(): Promise<void>;
}
