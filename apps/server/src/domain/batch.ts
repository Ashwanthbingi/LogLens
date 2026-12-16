import type { BatchStatus, DeploymentMarker, ParserType } from '@loglens/contracts';

export interface BatchRecord {
  batchId: string;
  contentHash: string;
  parserType: ParserType;
  status: BatchStatus;
  byteLength: number;
  deploymentMarkers: DeploymentMarker[];
  errorCode?: string;
}

export type NewBatchRecord = Omit<BatchRecord, 'batchId' | 'errorCode'>;
