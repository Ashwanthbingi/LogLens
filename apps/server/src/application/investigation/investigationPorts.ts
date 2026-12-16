import type { DiagnosticCheck, EvidenceSnapshot, Hypothesis, IncidentStatus } from '@loglens/contracts';

export interface IncidentRecord {
  incidentId: string;
  batchId: string;
  title: string;
  selectedGroupIds: string[];
  status: IncidentStatus;
  createdAt: Date;
  updatedAt: Date;
}

export type InvestigationStatus = 'queued' | 'running' | 'completed' | 'failed';
export type InvestigationStage = 'snapshot' | 'hypotheses' | 'checks' | 'validation' | 'complete';

export interface InvestigationRecord {
  investigationId: string;
  incidentId: string;
  batchId: string;
  status: InvestigationStatus;
  stage: InvestigationStage;
  targetGroupIds: string[];
  snapshot?: EvidenceSnapshot;
  hypotheses?: Hypothesis[];
  diagnosticChecks?: DiagnosticCheck[];
  provider?: string;
  model?: string;
  errorCode?: string;
  leaseToken?: string;
  leaseUntil?: Date;
  createdAt: Date;
  completedAt?: Date;
}

export interface IncidentRepositoryPort {
  createIncident(input: { batchId: string; title: string; selectedGroupIds: string[] }): Promise<IncidentRecord>;
  findIncident(incidentId: string): Promise<IncidentRecord | null>;
  updateIncidentStatus(incidentId: string, status: IncidentStatus): Promise<IncidentRecord | null>;
  deleteForBatch(batchId: string): Promise<void>;
  createRun(input: { incidentId: string; batchId: string; targetGroupIds: string[] }): Promise<InvestigationRecord>;
  findRun(investigationId: string): Promise<InvestigationRecord | null>;
  listRuns(incidentId: string): Promise<InvestigationRecord[]>;
  claimRun(investigationId: string, token: string, leaseUntil: Date): Promise<boolean>;
  saveSnapshotIfMissing(
    investigationId: string,
    token: string,
    snapshot: EvidenceSnapshot,
    provider: string,
    model: string,
  ): Promise<EvidenceSnapshot | null>;
  saveHypothesesIfMissing(
    investigationId: string,
    token: string,
    hypotheses: Hypothesis[],
  ): Promise<Hypothesis[] | null>;
  saveChecksIfMissing(investigationId: string, token: string, checks: DiagnosticCheck[]): Promise<boolean>;
  releaseRunLease(investigationId: string, token: string): Promise<void>;
  failRun(investigationId: string, errorCode: string): Promise<void>;
}

export interface InvestigationQueuePayload {
  investigationId: string;
}

export interface InvestigationQueuePort {
  enqueue(payload: InvestigationQueuePayload): Promise<void>;
  close(): Promise<void>;
}
