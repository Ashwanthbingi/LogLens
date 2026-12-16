import type { AnalysisRepositoryPort } from '../application/batches/batchPorts.js';
import { CorrelationGraphSchema, type CorrelationGraph, type ErrorGroup } from '@loglens/contracts';
import type { ErrorGroupRecord } from '../fingerprinting/fingerprint.js';
import { CorrelationGraphModel, ErrorGroupModel } from './analysisModel.js';

function toGroup(document: ErrorGroupRecord & { _id?: unknown }): ErrorGroup {
  return {
    groupId: document.groupId,
    batchId: document.batchId,
    fingerprint: document.fingerprint,
    algorithmVersion: document.algorithmVersion,
    service: document.service,
    ...(document.exceptionType === undefined ? {} : { exceptionType: document.exceptionType }),
    messageTemplate: document.messageTemplate,
    severity: document.severity,
    count: document.count,
    firstSeen: document.firstSeen?.toISOString() ?? null,
    lastSeen: document.lastSeen?.toISOString() ?? null,
    sampleEventIds: document.sampleEventIds,
  };
}

export class MongoAnalysisRepository implements AnalysisRepositoryPort {
  async replaceGroups(batchId: string, groups: readonly ErrorGroupRecord[]): Promise<void> {
    if (groups.length) {
      await ErrorGroupModel.bulkWrite(
        groups.map((group) => ({
          updateOne: {
            filter: { batchId, fingerprint: group.fingerprint },
            update: { $set: group },
            upsert: true,
          },
        })),
        { ordered: false },
      );
    }
    const fingerprints = groups.map(({ fingerprint }) => fingerprint);
    await ErrorGroupModel.deleteMany({ batchId, fingerprint: { $nin: fingerprints } }).exec();
  }

  async listGroups(batchId: string): Promise<ErrorGroup[]> {
    const groups = await ErrorGroupModel.find({ batchId }).sort({ count: -1, groupId: 1 }).lean().exec();
    return groups.map((group) => toGroup(group as ErrorGroupRecord & { _id?: unknown }));
  }

  async findGroup(groupId: string): Promise<ErrorGroup | null> {
    const group = await ErrorGroupModel.findOne({ groupId }).lean().exec();
    return group ? toGroup(group as ErrorGroupRecord & { _id?: unknown }) : null;
  }

  async saveGraph(graph: CorrelationGraph): Promise<void> {
    await CorrelationGraphModel.updateOne(
      { batchId: graph.batchId, version: graph.version },
      { $set: graph },
      { upsert: true },
    ).exec();
  }

  async findGraph(batchId: string): Promise<CorrelationGraph | null> {
    const document = await CorrelationGraphModel.findOne({ batchId }).sort({ version: -1 }).lean().exec();
    if (!document) return null;
    return CorrelationGraphSchema.parse({
      batchId: document.batchId,
      version: document.version,
      algorithmVersion: document.algorithmVersion,
      nodes: document.nodes,
      edges: document.edges,
      truncated: document.truncated,
      generatedAt: document.generatedAt,
    });
  }

  async deleteForBatch(batchId: string): Promise<void> {
    await Promise.all([
      ErrorGroupModel.deleteMany({ batchId }).exec(),
      CorrelationGraphModel.deleteMany({ batchId }).exec(),
    ]);
  }
}
