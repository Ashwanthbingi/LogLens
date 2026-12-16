import { randomUUID } from 'node:crypto';
import type { DiagnosticCheck, EvidenceSnapshot, Hypothesis, IncidentStatus } from '@loglens/contracts';
import type {
  IncidentRecord,
  IncidentRepositoryPort,
  InvestigationRecord,
} from '../application/investigation/investigationPorts.js';
import { IncidentModel, InvestigationModel } from './investigationModel.js';

function incidentFrom(document: Record<string, unknown> | null): IncidentRecord | null {
  if (!document) return null;
  return {
    incidentId: String(document.incidentId),
    batchId: String(document.batchId),
    title: String(document.title),
    selectedGroupIds: document.selectedGroupIds as string[],
    status: document.status as IncidentStatus,
    createdAt: document.createdAt as Date,
    updatedAt: document.updatedAt as Date,
  };
}

function runFrom(document: Record<string, unknown> | null): InvestigationRecord | null {
  if (!document) return null;
  return {
    investigationId: String(document.investigationId),
    incidentId: String(document.incidentId),
    batchId: String(document.batchId),
    status: document.status as InvestigationRecord['status'],
    stage: document.stage as InvestigationRecord['stage'],
    targetGroupIds: document.targetGroupIds as string[],
    ...(document.snapshot === undefined ? {} : { snapshot: document.snapshot as EvidenceSnapshot }),
    ...(document.hypotheses === undefined ? {} : { hypotheses: document.hypotheses as Hypothesis[] }),
    ...(document.diagnosticChecks === undefined
      ? {}
      : { diagnosticChecks: document.diagnosticChecks as DiagnosticCheck[] }),
    ...(document.provider === undefined ? {} : { provider: String(document.provider) }),
    ...(document.model === undefined ? {} : { model: String(document.model) }),
    ...(document.errorCode === undefined ? {} : { errorCode: String(document.errorCode) }),
    ...(document.leaseToken === undefined ? {} : { leaseToken: String(document.leaseToken) }),
    ...(document.leaseUntil === undefined ? {} : { leaseUntil: document.leaseUntil as Date }),
    createdAt: document.createdAt as Date,
    ...(document.completedAt === undefined ? {} : { completedAt: document.completedAt as Date }),
  };
}

export class MongoIncidentRepository implements IncidentRepositoryPort {
  async createIncident(input: { batchId: string; title: string; selectedGroupIds: string[] }): Promise<IncidentRecord> {
    const document = await IncidentModel.create({ incidentId: randomUUID(), ...input, status: 'open' });
    const record = incidentFrom(document.toObject() as unknown as Record<string, unknown>);
    if (!record) throw new Error('Incident create returned no record.');
    return record;
  }

  async findIncident(incidentId: string): Promise<IncidentRecord | null> {
    return incidentFrom((await IncidentModel.findOne({ incidentId }).lean().exec()) as Record<string, unknown> | null);
  }

  async updateIncidentStatus(incidentId: string, status: IncidentStatus): Promise<IncidentRecord | null> {
    return incidentFrom(
      (await IncidentModel.findOneAndUpdate(
        { incidentId },
        { $set: { status } },
        { returnDocument: 'after', runValidators: true },
      )
        .lean()
        .exec()) as Record<string, unknown> | null,
    );
  }

  async deleteForBatch(batchId: string): Promise<void> {
    const incidentIds = await IncidentModel.find({ batchId }).distinct('incidentId').exec();
    await Promise.all([
      InvestigationModel.deleteMany({ incidentId: { $in: incidentIds.map(String) } }).exec(),
      IncidentModel.deleteMany({ batchId }).exec(),
    ]);
  }

  async createRun(input: {
    incidentId: string;
    batchId: string;
    targetGroupIds: string[];
  }): Promise<InvestigationRecord> {
    const document = await InvestigationModel.create({
      investigationId: randomUUID(),
      ...input,
      status: 'queued',
      stage: 'snapshot',
    });
    const record = runFrom(document.toObject() as unknown as Record<string, unknown>);
    if (!record) throw new Error('Investigation create returned no record.');
    return record;
  }

  async findRun(investigationId: string): Promise<InvestigationRecord | null> {
    return runFrom(
      (await InvestigationModel.findOne({ investigationId }).lean().exec()) as Record<string, unknown> | null,
    );
  }

  async listRuns(incidentId: string): Promise<InvestigationRecord[]> {
    const records = await InvestigationModel.find({ incidentId })
      .sort({ createdAt: -1, investigationId: 1 })
      .lean()
      .exec();
    return records
      .map((record) => runFrom(record as unknown as Record<string, unknown>))
      .filter((record): record is InvestigationRecord => record !== null);
  }

  async claimRun(investigationId: string, token: string, leaseUntil: Date): Promise<boolean> {
    const document = await InvestigationModel.findOneAndUpdate(
      {
        investigationId,
        $or: [
          { status: 'queued' },
          { status: 'running', leaseUntil: { $lt: new Date() } },
          { status: 'running', leaseUntil: { $exists: false } },
        ],
      },
      { $set: { status: 'running', leaseToken: token, leaseUntil } },
      { returnDocument: 'after' },
    ).exec();
    return document !== null;
  }

  async saveSnapshotIfMissing(
    investigationId: string,
    token: string,
    snapshot: EvidenceSnapshot,
    provider: string,
    model: string,
  ): Promise<EvidenceSnapshot | null> {
    await InvestigationModel.updateOne(
      { investigationId, status: 'running', leaseToken: token, snapshot: { $exists: false } },
      { $set: { snapshot, stage: 'hypotheses', provider, model } },
    ).exec();
    const run = await this.findRun(investigationId);
    return run?.snapshot ?? null;
  }

  async saveHypothesesIfMissing(
    investigationId: string,
    token: string,
    hypotheses: Hypothesis[],
  ): Promise<Hypothesis[] | null> {
    await InvestigationModel.updateOne(
      { investigationId, status: 'running', leaseToken: token, hypotheses: { $exists: false } },
      { $set: { hypotheses, stage: 'checks' } },
    ).exec();
    const run = await this.findRun(investigationId);
    return run?.hypotheses ?? null;
  }

  async saveChecksIfMissing(investigationId: string, token: string, checks: DiagnosticCheck[]): Promise<boolean> {
    const update = await InvestigationModel.updateOne(
      { investigationId, status: 'running', leaseToken: token, diagnosticChecks: { $exists: false } },
      { $set: { diagnosticChecks: checks, stage: 'complete', status: 'completed', completedAt: new Date() } },
    ).exec();
    if (update.modifiedCount > 0) return true;
    const run = await this.findRun(investigationId);
    return run?.status === 'completed' && run.diagnosticChecks !== undefined;
  }

  async releaseRunLease(investigationId: string, token: string): Promise<void> {
    await InvestigationModel.updateOne(
      { investigationId, leaseToken: token },
      { $unset: { leaseToken: 1, leaseUntil: 1 } },
    ).exec();
  }

  async failRun(investigationId: string, errorCode: string): Promise<void> {
    await InvestigationModel.updateOne(
      { investigationId, status: { $in: ['queued', 'running'] } },
      {
        $set: { status: 'failed', stage: 'validation', errorCode, completedAt: new Date() },
        $unset: { leaseToken: 1, leaseUntil: 1 },
      },
    ).exec();
  }
}
