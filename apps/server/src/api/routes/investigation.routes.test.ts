import type { CorrelationGraph, ErrorGroup } from '@loglens/contracts';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../app.js';
import type { BatchRecord } from '../../domain/batch.js';
import type { AnalysisRepositoryPort, BatchRepository } from '../../application/batches/batchPorts.js';
import { createInvestigationService } from '../../application/investigation/investigationService.js';
import type {
  IncidentRecord,
  IncidentRepositoryPort,
  InvestigationQueuePayload,
  InvestigationQueuePort,
  InvestigationRecord,
} from '../../application/investigation/investigationPorts.js';

const now = new Date('2026-12-16T10:00:00Z');
const group: ErrorGroup = {
  groupId: 'group-1',
  batchId: 'batch-1',
  fingerprint: 'fingerprint-1',
  algorithmVersion: 'fp-v1',
  service: 'api',
  messageTemplate: 'connection refused',
  severity: 'ERROR',
  count: 1,
  firstSeen: now.toISOString(),
  lastSeen: now.toISOString(),
  sampleEventIds: ['batch-1:1'],
};

class FakeBatches implements BatchRepository {
  readonly batch: BatchRecord = {
    batchId: 'batch-1',
    contentHash: 'hash',
    parserType: 'jsonl',
    status: 'completed',
    byteLength: 12,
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
    createdAt: now,
  };
  async create() {
    return this.batch;
  }
  async findByContentHash() {
    return this.batch;
  }
  async findById(id: string) {
    return id === this.batch.batchId ? this.batch : null;
  }
  async listRecent() {
    return [this.batch];
  }
  async deleteById() {
    return true;
  }
  async transitionStatus() {
    return true;
  }
  async setProcessingResult() {
    return true;
  }
}

class FakeAnalysis implements AnalysisRepositoryPort {
  async replaceGroups() {}
  async listGroups() {
    return [group];
  }
  async findGroup(id: string) {
    return id === group.groupId ? group : null;
  }
  async saveGraph() {}
  async findGraph(): Promise<CorrelationGraph | null> {
    return null;
  }
  async deleteForBatch() {}
}

class FakeIncidents implements IncidentRepositoryPort {
  readonly incidents = new Map<string, IncidentRecord>();
  readonly runs = new Map<string, InvestigationRecord>();
  private nextId = 0;
  async createIncident(input: { batchId: string; title: string; selectedGroupIds: string[] }) {
    const id = `incident-${++this.nextId}`;
    const incident: IncidentRecord = {
      incidentId: id,
      ...input,
      status: 'open',
      createdAt: now,
      updatedAt: now,
    };
    this.incidents.set(id, incident);
    return incident;
  }
  async findIncident(id: string) {
    return this.incidents.get(id) ?? null;
  }
  async updateIncidentStatus(id: string, status: IncidentRecord['status']) {
    const incident = this.incidents.get(id);
    if (!incident) return null;
    incident.status = status;
    return incident;
  }
  async deleteForBatch() {}
  async createRun(input: { incidentId: string; batchId: string; targetGroupIds: string[] }) {
    const id = `run-${++this.nextId}`;
    const run: InvestigationRecord = {
      investigationId: id,
      ...input,
      status: 'queued',
      stage: 'snapshot',
      createdAt: now,
    };
    this.runs.set(id, run);
    return run;
  }
  async findRun(id: string) {
    return this.runs.get(id) ?? null;
  }
  async listRuns(id: string) {
    return [...this.runs.values()].filter((run) => run.incidentId === id);
  }
  async claimRun() {
    return false;
  }
  async saveSnapshotIfMissing() {
    return null;
  }
  async saveHypothesesIfMissing() {
    return null;
  }
  async saveChecksIfMissing() {
    return false;
  }
  async releaseRunLease() {}
  async failRun(id: string, errorCode: string) {
    const run = this.runs.get(id);
    if (run) {
      run.status = 'failed';
      run.errorCode = errorCode;
    }
  }
}

class FakeQueue implements InvestigationQueuePort {
  readonly jobs: InvestigationQueuePayload[] = [];
  fail = false;
  async enqueue(payload: InvestigationQueuePayload) {
    if (this.fail) throw new Error('redis transport detail');
    this.jobs.push(payload);
  }
  async close() {}
}

function createTestApp() {
  const batches = new FakeBatches();
  const incidents = new FakeIncidents();
  const queue = new FakeQueue();
  const service = createInvestigationService({
    batches,
    incidents,
    analysis: new FakeAnalysis(),
    queue,
  });
  const app = buildApp({
    corsOrigin: 'http://localhost:5173',
    logger: { error: vi.fn() },
    healthChecks: { mongo: async () => undefined, redis: async () => undefined },
    investigationService: service,
  });
  return { app, incidents, queue };
}

describe('incident and investigation API', () => {
  it('creates an incident, enqueues a run, and exposes run history', async () => {
    const { app, queue } = createTestApp();
    const created = await request(app)
      .post('/api/incidents')
      .send({
        batchId: 'batch-1',
        title: 'API failures',
        selectedGroupIds: ['group-1'],
      });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ status: 'open', selectedGroupIds: ['group-1'] });

    const started = await request(app)
      .post(`/api/incidents/${created.body.incidentId}/investigations`)
      .send({
        targetGroupIds: ['group-1'],
      });
    expect(started.status).toBe(202);
    expect(started.body).toMatchObject({ status: 'queued', stage: 'snapshot' });
    expect(queue.jobs).toEqual([{ investigationId: started.body.investigationId }]);

    const history = await request(app).get(`/api/incidents/${created.body.incidentId}/investigations`);
    expect(history.status).toBe(200);
    expect(history.body.items).toHaveLength(1);
  });

  it('rejects groups outside the batch and safely reports queue failure', async () => {
    const { app, queue, incidents } = createTestApp();
    const invalid = await request(app)
      .post('/api/incidents')
      .send({
        batchId: 'batch-1',
        title: 'Invalid group',
        selectedGroupIds: ['other-group'],
      });
    expect(invalid.status).toBe(400);

    const created = await request(app)
      .post('/api/incidents')
      .send({
        batchId: 'batch-1',
        title: 'API failures',
        selectedGroupIds: ['group-1'],
      });
    queue.fail = true;
    const started = await request(app).post(`/api/incidents/${created.body.incidentId}/investigations`).send({});
    expect(started.status).toBe(503);
    expect(started.text).not.toContain('redis transport detail');
    expect([...incidents.runs.values()][0]?.errorCode).toBe('QUEUE_UNAVAILABLE');
  });
});
