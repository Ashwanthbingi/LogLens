import { randomUUID } from 'node:crypto';
import type { BatchRepository, AnalysisRepositoryPort, LogEventRepository } from '../batches/batchPorts.js';
import type { IncidentRepositoryPort } from './investigationPorts.js';
import type { InvestigationQueuePayload } from './investigationPorts.js';
import type { InvestigationProvider } from '../../providers/investigationProvider.js';
import { ProviderRequestError } from '../../providers/investigationProvider.js';
import { selectEvidenceSnapshot } from '../../evidence/selectSnapshot.js';
import {
  InvalidInvestigationOutputError,
  validateDiagnosticChecks,
  validateHypotheses,
} from '../../investigation/validateOutput.js';

const LEASE_DURATION_MS = 90_000;

export async function processInvestigationJob(
  payload: InvestigationQueuePayload,
  dependencies: {
    incidents: IncidentRepositoryPort;
    batches: BatchRepository;
    events: LogEventRepository;
    analysis: AnalysisRepositoryPort;
    provider: InvestigationProvider;
  },
): Promise<void> {
  const existing = await dependencies.incidents.findRun(payload.investigationId);
  if (!existing || existing.status === 'completed' || existing.status === 'failed') return;

  const leaseToken = randomUUID();
  const claimed = await dependencies.incidents.claimRun(
    payload.investigationId,
    leaseToken,
    new Date(Date.now() + LEASE_DURATION_MS),
  );
  if (!claimed) return;

  try {
    let run = await dependencies.incidents.findRun(payload.investigationId);
    if (!run || run.status !== 'running') return;
    let snapshot = run.snapshot;
    if (!snapshot) {
      const batch = await dependencies.batches.findById(run.batchId);
      const incident = await dependencies.incidents.findIncident(run.incidentId);
      if (!batch || !incident || (batch.status !== 'completed' && batch.status !== 'partial')) {
        await dependencies.incidents.failRun(run.investigationId, 'INVESTIGATION_INPUT_UNAVAILABLE');
        return;
      }
      const [groups, graph, events] = await Promise.all([
        dependencies.analysis.listGroups(run.batchId),
        dependencies.analysis.findGraph(run.batchId),
        dependencies.events.listForBatch(run.batchId),
      ]);
      if (!graph) throw new Error('Batch graph is not available for investigation.');
      snapshot = selectEvidenceSnapshot({
        batchId: run.batchId,
        incidentId: run.incidentId,
        targetGroupIds: run.targetGroupIds,
        groups,
        graph,
        events,
      });
      snapshot =
        (await dependencies.incidents.saveSnapshotIfMissing(
          run.investigationId,
          leaseToken,
          snapshot,
          dependencies.provider.name,
          dependencies.provider.model,
        )) ?? undefined;
      if (!snapshot) throw new Error('Investigation snapshot could not be saved.');
    }

    run = await dependencies.incidents.findRun(payload.investigationId);
    if (!run || run.status !== 'running') return;
    let hypotheses = run.hypotheses;
    if (!hypotheses) {
      const raw = await dependencies.provider.generateHypotheses({ snapshot });
      const validated = validateHypotheses(raw, snapshot);
      hypotheses =
        (await dependencies.incidents.saveHypothesesIfMissing(run.investigationId, leaseToken, validated)) ?? undefined;
      if (!hypotheses) throw new Error('Validated hypotheses could not be persisted.');
    }

    run = await dependencies.incidents.findRun(payload.investigationId);
    if (!run || run.status !== 'running') return;
    if (run.diagnosticChecks) return;
    const rawChecks = await dependencies.provider.generateDiagnosticChecks({ snapshot, hypotheses });
    const checks = validateDiagnosticChecks(rawChecks, hypotheses);
    const saved = await dependencies.incidents.saveChecksIfMissing(run.investigationId, leaseToken, checks);
    if (!saved) throw new Error('Validated diagnostic checks could not be persisted.');
  } catch (error) {
    if (error instanceof InvalidInvestigationOutputError) {
      await dependencies.incidents.failRun(payload.investigationId, 'INVALID_AI_OUTPUT');
      return;
    }
    if (error instanceof ProviderRequestError && !error.retryable) {
      await dependencies.incidents.failRun(payload.investigationId, error.code);
      return;
    }
    throw error;
  } finally {
    await dependencies.incidents.releaseRunLease(payload.investigationId, leaseToken);
  }
}
