import type { BatchRecord, NewBatchRecord } from '../domain/batch.js';
import type { BatchDiagnostic, BatchStats } from '../domain/batch.js';
import { canTransitionBatchStatus } from '../domain/batchStatus.js';
import type { BatchRepository } from '../application/batches/batchPorts.js';
import { BatchModel, type BatchFields } from './batchModel.js';
import type { HydratedDocument } from 'mongoose';

function toBatchRecord(document: HydratedDocument<BatchFields>): BatchRecord {
  const stats = document.stats;
  return {
    batchId: document._id.toString(),
    contentHash: document.contentHash,
    parserType: document.parserType,
    status: document.status,
    byteLength: document.byteLength,
    deploymentMarkers: (document.deploymentMarkers ?? []).map((marker) => ({
      service: marker.service,
      version: marker.version,
      deployedAt: marker.deployedAt,
      ...(marker.note === undefined ? {} : { note: marker.note }),
    })),
    deploymentMarkerRedactedFields: document.deploymentMarkerRedactedFields ?? 0,
    stats: {
      totalLines: stats?.totalLines ?? 0,
      acceptedEvents: stats?.acceptedEvents ?? 0,
      malformedRecords: stats?.malformedRecords ?? 0,
      errorGroups: stats?.errorGroups ?? 0,
      redactedFields: stats?.redactedFields ?? 0,
      deploymentMarkerCount: stats?.deploymentMarkerCount ?? 0,
    },
    diagnostics: (document.diagnostics ?? []).map((diagnostic) => ({
      sourceLine: diagnostic.sourceLine,
      code: diagnostic.code,
    })),
    createdAt: document.createdAt,
    ...(document.errorCode === undefined ? {} : { errorCode: document.errorCode }),
  };
}

export class MongoBatchRepository implements BatchRepository {
  async create(batch: NewBatchRecord): Promise<BatchRecord> {
    return toBatchRecord(await BatchModel.create(batch));
  }

  async findByContentHash(contentHash: string): Promise<BatchRecord | null> {
    const document = await BatchModel.findOne({ contentHash }).exec();
    return document ? toBatchRecord(document) : null;
  }

  async findById(batchId: string): Promise<BatchRecord | null> {
    const document = await BatchModel.findById(batchId).exec();
    return document ? toBatchRecord(document) : null;
  }

  async listRecent(limit: number): Promise<BatchRecord[]> {
    const records = await BatchModel.find().sort({ createdAt: -1, _id: 1 }).limit(limit).exec();
    return records.map(toBatchRecord);
  }

  async deleteById(batchId: string): Promise<boolean> {
    const result = await BatchModel.deleteOne({ _id: batchId }).exec();
    return result.deletedCount > 0;
  }

  async transitionStatus(
    batchId: string,
    expectedFrom: BatchRecord['status'],
    to: BatchRecord['status'],
    errorCode?: string,
  ): Promise<boolean> {
    if (!canTransitionBatchStatus(expectedFrom, to)) {
      return false;
    }

    const fields: Partial<BatchFields> = { status: to };
    if (errorCode !== undefined) {
      fields.errorCode = errorCode;
    }

    const updated = await BatchModel.findOneAndUpdate(
      { _id: batchId, status: expectedFrom },
      { $set: fields },
      { returnDocument: 'after' },
    ).exec();
    return updated !== null;
  }

  async setProcessingResult(batchId: string, stats: BatchStats, diagnostics: BatchDiagnostic[]): Promise<boolean> {
    const updated = await BatchModel.findOneAndUpdate(
      { _id: batchId, status: { $in: ['parsing', 'correlating'] } },
      { $set: { stats, diagnostics } },
      { returnDocument: 'after' },
    ).exec();
    return updated !== null;
  }
}
