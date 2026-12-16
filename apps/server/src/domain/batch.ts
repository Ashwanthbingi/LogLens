import type { BatchStatus, DeploymentMarker, ParserType } from '@loglens/contracts';

export interface BatchStats {
  totalLines: number;
  acceptedEvents: number;
  malformedRecords: number;
  errorGroups: number;
  redactedFields: number;
  deploymentMarkerCount: number;
}

export interface BatchDiagnostic {
  sourceLine: number;
  code: string;
}

export interface BatchRecord {
  batchId: string;
  contentHash: string;
  parserType: ParserType;
  status: BatchStatus;
  byteLength: number;
  deploymentMarkers: DeploymentMarker[];
  deploymentMarkerRedactedFields: number;
  stats: BatchStats;
  diagnostics: BatchDiagnostic[];
  createdAt?: Date;
  errorCode?: string;
}

export type NewBatchRecord = Omit<BatchRecord, 'batchId' | 'errorCode'>;
