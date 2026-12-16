import { describe, expect, it } from 'vitest';
import type {
  BatchStatus,
  CorrelationGraph,
  DiagnosticCheck,
  ErrorGroup,
  EvidenceSnapshot,
  Hypothesis,
  IncidentStatus,
  LogEvent,
} from '@loglens/contracts';
import type { BatchRecord } from '../../domain/batch.js';
import type { AnalysisRepositoryPort, BatchRepository, LogEventRepository } from '../batches/batchPorts.js';
import type { IncidentRecord, IncidentRepositoryPort, InvestigationRecord } from './investigationPorts.js';
import { processInvestigationJob } from './processInvestigation.js';
import { MockInvestigationProvider } from '../../providers/investigationProvider.js';

const event: LogEvent = {
  batchId: 'batch-1',
  eventKey: 'batch-1:1',
  eventType: 'log',
  sourceRecordIndex: 1,
  timestamp: new Date('2026-12-16T10:00:00Z'),
  timestampStatus: 'valid',
  level: 'ERROR',
  service: 'api',
  logger: 'Application',
  message: 'connection refused',
  stackFrames: [],
  fingerprint: 'fingerprint-1',
};

const group: ErrorGroup = {
  groupId: 'group-1',
  batchId: 'batch-1',
  fingerprint: 'fingerprint-1',
  algorithmVersion: 'fp-v1',
  service: 'api',
  messageTemplate: 'connection refused',
  severity: 'ERROR',
  count: 1,
  firstSeen: '2026-12-16T10:00:00.000Z',
  lastSeen: '2026-12-16T10:00:00.000Z',
  sampleEventIds: [event.eventKey],
};

const graph: CorrelationGraph = {
  batchId: 'batch-1',
  version: 1,
  algorithmVersion: 'correlation-v1',
  nodes: [],
  edges: [],
  truncated: false,
  generatedAt: '2026-12-16T10:01:00.000Z',
};

class FakeIncidentRepository implements IncidentRepositoryPort {
  incident: IncidentRecord = {
    incidentId: 'incident-1',
    batchId: 'batch-1',
    title: 'API failures',
    selectedGroupIds: ['group-1'],
    status: 'open',
    createdAt: new Date('2026-12-16T10:01:00Z'),
    updatedAt: new Date('2026-12-16T10:01:00Z'),
  };
  run: InvestigationRecord = {
    investigationId: 'investigation-1',
    incidentId: 'incident-1',
    batchId: 'batch-1',
    status: 'queued',
    stage: 'snapshot',
    targetGroupIds: ['group-1'],
    createdAt: new Date('2026-12-16T10:01:00Z'),
  };
  token?: string;

  async createIncident(): Promise<IncidentRecord> {
    return this.incident;
  }
  async findIncident(): Promise<IncidentRecord> {
    return this.incident;
  }
  async updateIncidentStatus(_id: string, status: IncidentStatus): Promise<IncidentRecord> {
    this.incident.status = status;
    return this.incident;
  }
  async deleteForBatch(): Promise<void> {}
  async createRun(): Promise<InvestigationRecord> {
    return this.run;
  }
  async findRun(): Promise<InvestigationRecord> {
    return this.run;
  }
  async listRuns(): Promise<InvestigationRecord[]> {
    return [this.run];
  }
  async claimRun(_id: string, token: string): Promise<boolean> {
    if (this.token) return false;
    this.token = token;
    this.run.status = 'running';
    return true;
  }
  async saveSnapshotIfMissing(
    _id: string,
    token: string,
    snapshot: EvidenceSnapshot,
    provider: string,
    model: string,
  ): Promise<EvidenceSnapshot | null> {
    if (this.token !== token) return null;
    this.run.snapshot ??= snapshot;
    this.run.provider = provider;
    this.run.model = model;
    this.run.stage = 'hypotheses';
    return this.run.snapshot;
  }
  async saveHypothesesIfMissing(_id: string, token: string, hypotheses: Hypothesis[]): Promise<Hypothesis[] | null> {
    if (this.token !== token) return null;
    this.run.hypotheses ??= hypotheses;
    this.run.stage = 'checks';
    return this.run.hypotheses;
  }
  async saveChecksIfMissing(_id: string, token: string, checks: DiagnosticCheck[]): Promise<boolean> {
    if (this.token !== token) return false;
    this.run.diagnosticChecks ??= checks;
    this.run.status = 'completed';
    this.run.stage = 'complete';
    this.run.completedAt = new Date();
    return true;
  }
  async releaseRunLease(_id: string, token: string): Promise<void> {
    if (this.token === token) this.token = undefined;
  }
  async failRun(_id: string, code: string): Promise<void> {
    this.run.status = 'failed';
    this.run.errorCode = code;
  }
}

class FakeBatchRepository implements BatchRepository {
  batch: BatchRecord = {
    batchId: 'batch-1',
    contentHash: 'hash',
    parserType: 'jsonl',
    status: 'completed',
    byteLength: 10,
    deploymentMarkers: [],
    deploymentMarkerRedactedFields: 0,
    stats: {
      totalLines: 1,
      acceptedEvents: 1,
      malformedRecords: 0,
      errorGroups: 1,
      redactedFields: 0,
      deploymentMarkerCount: 0,
    },
    diagnostics: [],
    createdAt: new Date('2026-12-16T10:00:00Z'),
  };
  async create() {
    return this.batch;
  }
  async findByContentHash() {
    return this.batch;
  }
  async findById() {
    return this.batch;
  }
  async listRecent() {
    return [this.batch];
  }
  async deleteById() {
    return true;
  }
  async transitionStatus(_id: string, _from: BatchStatus, to: BatchStatus) {
    this.batch.status = to;
    return true;
  }
  async setProcessingResult() {
    return true;
  }
}

class FakeEventRepository implements LogEventRepository {
  events = [event];
  async upsertMany() {}
  async listForBatch() {
    return this.events;
  }
  async findPage() {
    return this.events;
  }
  async countForBatch() {
    return this.events.length;
  }
  async deleteForBatch() {}
}

class FakeAnalysisRepository implements AnalysisRepositoryPort {
  async replaceGroups() {}
  async listGroups() {
    return [group];
  }
  async findGroup() {
    return group;
  }
  async saveGraph() {}
  async findGraph() {
    return graph;
  }
  async deleteForBatch() {}
}

describe('processInvestigationJob', () => {
  it('stores a bounded snapshot and completes both validated mock stages idempotently', async () => {
    const incidents = new FakeIncidentRepository();
    const deps = {
      incidents,
      batches: new FakeBatchRepository(),
      events: new FakeEventRepository(),
      analysis: new FakeAnalysisRepository(),
      provider: new MockInvestigationProvider(),
    };
    await processInvestigationJob({ investigationId: 'investigation-1' }, deps);
    const snapshot = incidents.run.snapshot;
    await processInvestigationJob({ investigationId: 'investigation-1' }, deps);

    expect(incidents.run.status).toBe('completed');
    expect(incidents.run.provider).toBe('mock');
    expect(incidents.run.hypotheses?.[0]?.supportingEvidence[0]?.eventId).toBe('batch-1:1');
    expect(incidents.run.diagnosticChecks?.[0]?.safety).toBe('read-only');
    expect(incidents.run.snapshot).toBe(snapshot);
  });

  it('resumes from saved snapshot and hypotheses after transient provider failure', async () => {
    const incidents = new FakeIncidentRepository();
    const mock = new MockInvestigationProvider();
    let checkCalls = 0;
    const provider = {
      ...mock,
      name: mock.name,
      model: mock.model,
      generateHypotheses: (input: Parameters<typeof mock.generateHypotheses>[0]) => mock.generateHypotheses(input),
      generateDiagnosticChecks: async (input: Parameters<typeof mock.generateDiagnosticChecks>[0]) => {
        checkCalls += 1;
        if (checkCalls === 1) throw new Error('temporary provider issue');
        return mock.generateDiagnosticChecks(input);
      },
    };
    const events = new FakeEventRepository();
    const deps = {
      incidents,
      batches: new FakeBatchRepository(),
      events,
      analysis: new FakeAnalysisRepository(),
      provider,
    };
    await expect(processInvestigationJob({ investigationId: 'investigation-1' }, deps)).rejects.toThrow();
    const savedSnapshot = incidents.run.snapshot;
    events.events = [];
    await processInvestigationJob({ investigationId: 'investigation-1' }, deps);

    expect(incidents.run.status).toBe('completed');
    expect(incidents.run.snapshot).toBe(savedSnapshot);
    expect(checkCalls).toBe(2);
  });
});
