import type { CorrelationGraph, EvidenceSnapshot, ErrorGroup, GraphEdge, LogEvent } from '@loglens/contracts';
import { EvidenceSnapshotSchema } from '@loglens/contracts';

export const SNAPSHOT_EVENT_LIMIT = 40;
export const SNAPSHOT_CHARACTER_LIMIT = 12_000;
export const EVIDENCE_SELECTION_ALGORITHM_VERSION = 'evidence-v1';
const CONTEXT_WINDOW_MS = 30 * 60 * 1000;

interface Candidate {
  event: LogEvent;
  reasons: string[];
  priority: number;
}

function time(event: LogEvent): number | undefined {
  return event.timestampStatus === 'valid' &&
    event.timestamp instanceof Date &&
    !Number.isNaN(event.timestamp.getTime())
    ? event.timestamp.getTime()
    : undefined;
}

function orderEvents(events: readonly LogEvent[]): LogEvent[] {
  return [...events].sort((a, b) => {
    const timeDelta = (time(a) ?? Number.MAX_SAFE_INTEGER) - (time(b) ?? Number.MAX_SAFE_INTEGER);
    return timeDelta || a.sourceRecordIndex - b.sourceRecordIndex || a.eventKey.localeCompare(b.eventKey);
  });
}

function sampleEvenly(events: readonly LogEvent[], limit: number): LogEvent[] {
  const ordered = orderEvents(events);
  if (ordered.length <= limit) return ordered;
  if (limit <= 1) return [ordered[0]].filter((event): event is LogEvent => event !== undefined);
  const selected: LogEvent[] = [];
  for (let index = 0; index < limit; index += 1) {
    const record = ordered[Math.round((index * (ordered.length - 1)) / (limit - 1))];
    if (record && !selected.some((existing) => existing.eventKey === record.eventKey)) selected.push(record);
  }
  return selected;
}

function addCandidates(
  candidates: Map<string, Candidate>,
  events: readonly LogEvent[],
  reason: string,
  priority: number,
  limit: number,
): void {
  for (const event of events.slice(0, limit)) {
    const current = candidates.get(event.eventKey);
    if (current) {
      if (!current.reasons.includes(reason)) current.reasons.push(reason);
      current.priority = Math.max(current.priority, priority);
    } else {
      candidates.set(event.eventKey, { event, reasons: [reason], priority });
    }
  }
}

function toSnapshotEvent(candidate: Candidate): EvidenceSnapshot['events'][number] {
  const message =
    candidate.event.message.length > 2000 ? `${candidate.event.message.slice(0, 1997)}...` : candidate.event.message;
  return {
    eventId: candidate.event.eventKey,
    timestamp: candidate.event.timestamp?.toISOString() ?? null,
    service: candidate.event.service,
    level: candidate.event.level,
    message,
    ...(candidate.event.sourceLineStart === undefined ? {} : { sourceLineStart: candidate.event.sourceLineStart }),
    ...(candidate.event.sourceLineEnd === undefined ? {} : { sourceLineEnd: candidate.event.sourceLineEnd }),
    selectionReasons: candidate.reasons.slice(0, 5),
  };
}

function snapshotCharacterCount(snapshot: EvidenceSnapshot): number {
  return JSON.stringify(snapshot).length;
}

function buildSelectedRelationships(
  graph: CorrelationGraph,
  targetGroupIds: Set<string>,
  selectedEventIds: Set<string>,
): GraphEdge[] {
  return graph.edges
    .filter(
      (edge) =>
        targetGroupIds.has(edge.source) ||
        targetGroupIds.has(edge.target) ||
        edge.supportingEventIds.some((id) => selectedEventIds.has(id)),
    )
    .map((edge) => ({
      ...edge,
      supportingEventIds: edge.supportingEventIds.filter((id) => selectedEventIds.has(id)),
    }))
    .filter((edge) => edge.supportingEventIds.length > 0)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, 40);
}

export function selectEvidenceSnapshot(input: {
  batchId: string;
  incidentId: string;
  targetGroupIds: readonly string[];
  groups: readonly ErrorGroup[];
  graph: CorrelationGraph;
  events: readonly LogEvent[];
  generatedAt?: Date;
}): EvidenceSnapshot {
  const targetGroups = input.groups.filter((group) => input.targetGroupIds.includes(group.groupId));
  if (targetGroups.length !== input.targetGroupIds.length || targetGroups.length === 0) {
    throw new Error('Evidence snapshot targets must resolve to groups in the batch.');
  }
  const targetFingerprints = new Set(targetGroups.map((group) => group.fingerprint));
  const targetEvents = input.events.filter((event) => event.fingerprint && targetFingerprints.has(event.fingerprint));
  const targetTraceIds = new Set(targetEvents.flatMap((event) => (event.traceId ? [event.traceId] : [])));
  const targetServices = new Set(targetGroups.map((group) => group.service));
  const earliestTargetTime = targetGroups
    .map((group) => (group.firstSeen ? new Date(group.firstSeen).getTime() : undefined))
    .filter((value): value is number => value !== undefined)
    .sort((a, b) => a - b)[0];
  const eventsByCategory = new Map<string, Candidate>();

  addCandidates(eventsByCategory, sampleEvenly(targetEvents, 15), 'target-group', 5, 15);

  const traceContext = orderEvents(
    input.events.filter(
      (event) =>
        event.eventType === 'log' &&
        event.traceId !== undefined &&
        targetTraceIds.has(event.traceId) &&
        !targetFingerprints.has(event.fingerprint ?? ''),
    ),
  );
  addCandidates(eventsByCategory, traceContext, 'same-trace', 4, 8);

  const serviceContext = orderEvents(
    input.events.filter((event) => {
      if (
        event.eventType !== 'log' ||
        !targetServices.has(event.service) ||
        targetFingerprints.has(event.fingerprint ?? '')
      ) {
        return false;
      }
      if (earliestTargetTime === undefined) return true;
      const timestamp = time(event);
      return timestamp !== undefined && Math.abs(timestamp - earliestTargetTime) <= CONTEXT_WINDOW_MS;
    }),
  );
  addCandidates(eventsByCategory, serviceContext, 'same-service-context', 3, 7);

  const deploymentContext = orderEvents(
    input.events.filter(
      (event) =>
        event.eventType === 'deployment' &&
        targetServices.has(event.service) &&
        (earliestTargetTime === undefined ||
          (time(event) !== undefined &&
            (time(event) as number) <= earliestTargetTime &&
            earliestTargetTime - (time(event) as number) <= CONTEXT_WINDOW_MS)),
    ),
  );
  addCandidates(eventsByCategory, deploymentContext, 'deployment-context', 3, 3);

  const counterEvidence = orderEvents(
    input.events.filter((event) => {
      if (
        event.eventType !== 'log' ||
        !targetServices.has(event.service) ||
        targetFingerprints.has(event.fingerprint ?? '')
      ) {
        return false;
      }
      const timestamp = time(event);
      return (
        earliestTargetTime !== undefined &&
        timestamp !== undefined &&
        timestamp < earliestTargetTime &&
        (event.level === 'ERROR' || event.level === 'FATAL' || event.level === 'WARN')
      );
    }),
  );
  addCandidates(eventsByCategory, counterEvidence, 'counter-evidence', 4, 7);

  const orderedCandidates = [...eventsByCategory.values()]
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        (time(a.event) ?? Number.MAX_SAFE_INTEGER) - (time(b.event) ?? Number.MAX_SAFE_INTEGER) ||
        a.event.sourceRecordIndex - b.event.sourceRecordIndex,
    )
    .slice(0, SNAPSHOT_EVENT_LIMIT);

  const generatedAt = (input.generatedAt ?? new Date()).toISOString();
  const selectedEventIds = new Set(orderedCandidates.map(({ event }) => event.eventKey));
  let selectedEvents = orderedCandidates.map(toSnapshotEvent);
  let relationships = buildSelectedRelationships(input.graph, new Set(input.targetGroupIds), selectedEventIds);
  const allRelevantEvents = input.events.filter((event) => {
    return (
      targetFingerprints.has(event.fingerprint ?? '') ||
      (event.traceId !== undefined && targetTraceIds.has(event.traceId)) ||
      targetServices.has(event.service)
    );
  });
  const makeSnapshot = (): EvidenceSnapshot =>
    EvidenceSnapshotSchema.parse({
      snapshotVersion: '1',
      selectionAlgorithmVersion: EVIDENCE_SELECTION_ALGORITHM_VERSION,
      batchId: input.batchId,
      incidentId: input.incidentId,
      targetGroupIds: [...input.targetGroupIds],
      graphVersion: input.graph.version,
      generatedAt,
      summaryMetrics: {
        targetGroupCount: targetGroups.reduce((total, group) => total + group.count, 0),
        baselineCount: selectedEvents.filter((event) => event.selectionReasons.includes('counter-evidence')).length,
        timeWindow: '30-minute context window around the earliest selected-group event when timestamps are valid',
      },
      events: selectedEvents,
      relationships,
      omittedEvidenceCounts: {
        events: Math.max(0, allRelevantEvents.length - selectedEvents.length),
        edges: Math.max(0, input.graph.edges.length - relationships.length),
      },
    });

  let snapshot = makeSnapshot();
  while (snapshotCharacterCount(snapshot) > SNAPSHOT_CHARACTER_LIMIT && selectedEvents.length > 1) {
    selectedEvents = selectedEvents.slice(0, -1);
    snapshot = makeSnapshot();
  }
  while (snapshotCharacterCount(snapshot) > SNAPSHOT_CHARACTER_LIMIT && relationships.length > 0) {
    relationships = relationships.slice(0, -1);
    snapshot = makeSnapshot();
  }
  if (snapshotCharacterCount(snapshot) > SNAPSHOT_CHARACTER_LIMIT) {
    selectedEvents = selectedEvents.map((event) => ({ ...event, message: event.message.slice(0, 100) }));
    snapshot = makeSnapshot();
  }
  if (snapshotCharacterCount(snapshot) > SNAPSHOT_CHARACTER_LIMIT) {
    throw new Error('Unable to fit evidence snapshot within the configured character budget.');
  }
  return snapshot;
}
