import type { BatchRecord, NewBatchRecord } from '../domain/batch.js';
import { canTransitionBatchStatus } from '../domain/batchStatus.js';
import type { BatchRepository } from '../application/batches/batchPorts.js';
import { BatchModel, type BatchFields } from './batchModel.js';
import type { HydratedDocument } from 'mongoose';

function toBatchRecord(document: HydratedDocument<BatchFields>): BatchRecord {
  return {
    batchId: document._id.toString(),
    contentHash: document.contentHash,
    parserType: document.parserType,
    status: document.status,
    byteLength: document.byteLength,
    deploymentMarkers: document.deploymentMarkers.map((marker) => ({
      service: marker.service,
      version: marker.version,
      deployedAt: marker.deployedAt,
      ...(marker.note === undefined ? {} : { note: marker.note }),
    })),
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
      { new: true },
    ).exec();
    return updated !== null;
  }
}
