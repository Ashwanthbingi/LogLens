import type { BatchStatus } from '@loglens/contracts';
import type { BatchRecord, NewBatchRecord } from '../../domain/batch.js';

export interface BatchRepository {
  create(batch: NewBatchRecord): Promise<BatchRecord>;
  findByContentHash(contentHash: string): Promise<BatchRecord | null>;
  findById(batchId: string): Promise<BatchRecord | null>;
  transitionStatus(
    batchId: string,
    expectedFrom: BatchStatus,
    to: BatchStatus,
    errorCode?: string,
  ): Promise<boolean>;
}

export interface BatchQueuePayload {
  batchId: string;
  contentBase64: string;
}

export interface BatchQueuePort {
  enqueue(payload: BatchQueuePayload): Promise<void>;
  close(): Promise<void>;
}
