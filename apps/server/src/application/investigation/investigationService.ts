import {
  IncidentCreateSchema,
  IncidentSchema,
  IncidentStatusUpdateSchema,
  InvestigationStartSchema,
  InvestigationListSchema,
  InvestigationRunSchema,
  type Incident,
  type InvestigationRun,
} from '@loglens/contracts';
import type { BatchRepository } from '../batches/batchPorts.js';
import type { IncidentRepositoryPort, InvestigationRecord, InvestigationQueuePort } from './investigationPorts.js';
import { AppError } from '../../domain/appError.js';

function publicRun(run: InvestigationRecord | null): InvestigationRun {
  if (!run) throw new AppError(404, 'INVESTIGATION_NOT_FOUND', 'Investigation was not found.');
  return InvestigationRunSchema.parse({
    investigationId: run.investigationId,
    incidentId: run.incidentId,
    batchId: run.batchId,
    status: run.status,
    stage: run.stage,
    ...(run.snapshot === undefined ? {} : { snapshot: run.snapshot }),
    ...(run.hypotheses === undefined ? {} : { hypotheses: run.hypotheses }),
    ...(run.diagnosticChecks === undefined ? {} : { diagnosticChecks: run.diagnosticChecks }),
    ...(run.provider === undefined ? {} : { provider: run.provider }),
    ...(run.model === undefined ? {} : { model: run.model }),
    ...(run.errorCode === undefined ? {} : { errorCode: run.errorCode }),
    createdAt: run.createdAt.toISOString(),
    ...(run.completedAt === undefined ? {} : { completedAt: run.completedAt.toISOString() }),
  });
}

function publicIncident(incident: Awaited<ReturnType<IncidentRepositoryPort['findIncident']>>): Incident {
  if (!incident) throw new AppError(404, 'INCIDENT_NOT_FOUND', 'Incident was not found.');
  return IncidentSchema.parse({
    incidentId: incident.incidentId,
    batchId: incident.batchId,
    title: incident.title,
    selectedGroupIds: incident.selectedGroupIds,
    status: incident.status,
    createdAt: incident.createdAt.toISOString(),
    updatedAt: incident.updatedAt.toISOString(),
  });
}

export interface InvestigationService {
  createIncident(input: unknown): Promise<Incident>;
  getIncident(incidentId: string): Promise<Incident>;
  updateIncidentStatus(incidentId: string, input: unknown): Promise<Incident>;
  listInvestigations(incidentId: string): Promise<ReturnType<typeof InvestigationListSchema.parse>>;
  createInvestigation(incidentId: string, input: unknown): Promise<InvestigationRun>;
  getInvestigation(investigationId: string): Promise<InvestigationRun>;
}

export function createInvestigationService(dependencies: {
  batches: BatchRepository;
  incidents: IncidentRepositoryPort;
  analysis: import('../batches/batchPorts.js').AnalysisRepositoryPort;
  queue: InvestigationQueuePort;
}): InvestigationService {
  return {
    async createIncident(input) {
      const parsed = IncidentCreateSchema.safeParse(input);
      if (!parsed.success) throw new AppError(400, 'INVALID_INCIDENT', 'Incident details are invalid.');
      const batch = await dependencies.batches.findById(parsed.data.batchId);
      if (!batch) throw new AppError(404, 'BATCH_NOT_FOUND', 'Batch was not found.');
      if (batch.status !== 'completed' && batch.status !== 'partial') {
        throw new AppError(409, 'BATCH_NOT_READY', 'Incident creation requires a processed batch.');
      }
      const groups = await dependencies.analysis.listGroups(batch.batchId);
      const groupIds = new Set(groups.map(({ groupId }) => groupId));
      if (parsed.data.selectedGroupIds.some((groupId) => !groupIds.has(groupId))) {
        throw new AppError(400, 'INVALID_ERROR_GROUP', 'Every selected error group must belong to the batch.');
      }
      return publicIncident(await dependencies.incidents.createIncident(parsed.data));
    },
    async getIncident(incidentId) {
      return publicIncident(await dependencies.incidents.findIncident(incidentId));
    },
    async updateIncidentStatus(incidentId, input) {
      const parsed = IncidentStatusUpdateSchema.safeParse(input);
      if (!parsed.success) throw new AppError(400, 'INVALID_INCIDENT_STATUS', 'Incident status is invalid.');
      const updated = await dependencies.incidents.updateIncidentStatus(incidentId, parsed.data.status);
      return publicIncident(updated);
    },
    async listInvestigations(incidentId) {
      const incident = await dependencies.incidents.findIncident(incidentId);
      if (!incident) throw new AppError(404, 'INCIDENT_NOT_FOUND', 'Incident was not found.');
      return InvestigationListSchema.parse({
        incidentId,
        items: (await dependencies.incidents.listRuns(incidentId)).map(publicRun),
      });
    },
    async createInvestigation(incidentId, input) {
      const incident = await dependencies.incidents.findIncident(incidentId);
      if (!incident) throw new AppError(404, 'INCIDENT_NOT_FOUND', 'Incident was not found.');
      const parsed = InvestigationStartSchema.safeParse(input);
      if (!parsed.success) {
        throw new AppError(400, 'INVALID_INVESTIGATION', 'Investigation details are invalid.');
      }
      const targetGroupIds = parsed.data.targetGroupIds ?? incident.selectedGroupIds;
      if (targetGroupIds.some((groupId) => !incident.selectedGroupIds.includes(groupId))) {
        throw new AppError(400, 'INVALID_ERROR_GROUP', 'Every target group must belong to the incident.');
      }
      const run = await dependencies.incidents.createRun({
        incidentId,
        batchId: incident.batchId,
        targetGroupIds,
      });
      try {
        await dependencies.queue.enqueue({ investigationId: run.investigationId });
      } catch {
        await dependencies.incidents.failRun(run.investigationId, 'QUEUE_UNAVAILABLE');
        throw new AppError(503, 'QUEUE_UNAVAILABLE', 'Investigation queue is temporarily unavailable.');
      }
      return publicRun(run);
    },
    async getInvestigation(investigationId) {
      return publicRun(await dependencies.incidents.findRun(investigationId));
    },
  };
}
