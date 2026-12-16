import { createHash } from 'node:crypto';
import type { CorrelationGraph, GraphEdge, GraphNode, LogEvent } from '@loglens/contracts';
import type { ErrorGroupRecord, EventWithFingerprint } from '../fingerprinting/fingerprint.js';

export const CORRELATION_ALGORITHM_VERSION = 'correlation-v1';
export const MAX_GRAPH_NODES = 100;
export const MAX_GRAPH_EDGES = 250;
const TEMPORAL_WINDOW_MS = 5 * 60 * 1000;
const DEPLOYMENT_WINDOW_MS = 30 * 60 * 1000;

function stableId(prefix: string, value: string): string {
  return `${prefix}_${createHash('sha256').update(value).digest('hex').slice(0, 24)}`;
}

function eventId(event: LogEvent): string {
  return event.eventKey;
}

function addEdge(edges: Map<string, GraphEdge>, edge: Omit<GraphEdge, 'id'> & { id?: string }): void {
  const id = edge.id ?? stableId('edge', `${edge.type}|${edge.source}|${edge.target}`);
  const current = edges.get(id);
  if (current) {
    const refs = [...new Set([...current.supportingEventIds, ...edge.supportingEventIds])].sort();
    edges.set(id, { ...current, supportingEventIds: refs.slice(0, 25) });
  } else {
    edges.set(id, { ...edge, id, supportingEventIds: [...new Set(edge.supportingEventIds)].sort().slice(0, 25) });
  }
}

function validTimestamp(event: LogEvent): Date | undefined {
  return event.timestampStatus === 'valid' &&
    event.timestamp instanceof Date &&
    !Number.isNaN(event.timestamp.getTime())
    ? event.timestamp
    : undefined;
}

export function buildCorrelationGraph(
  batchId: string,
  groups: readonly ErrorGroupRecord[],
  events: readonly EventWithFingerprint[],
  generatedAt = new Date(),
): CorrelationGraph {
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  const groupByFingerprint = new Map(groups.map((group) => [group.fingerprint, group]));
  const eventsByFingerprint = new Map<string, LogEvent[]>();
  const deployments = events.filter((event) => event.eventType === 'deployment');

  for (const group of groups) {
    nodes.set(group.groupId, {
      id: group.groupId,
      type: 'error_group',
      label: `${group.exceptionType ?? group.messageTemplate.slice(0, 80)} · ${group.count}`,
      groupId: group.groupId,
      service: group.service,
      count: group.count,
    });
    const serviceId = stableId('service', `${batchId}|${group.service}`);
    nodes.set(serviceId, { id: serviceId, type: 'service', label: group.service, service: group.service });
    addEdge(edges, {
      source: group.groupId,
      target: serviceId,
      type: 'belongs_to_service',
      score: 15,
      reason: `Observed in service ${group.service}.`,
      supportingEventIds: group.sampleEventIds,
    });
  }

  for (const event of events) {
    if (event.fingerprint) {
      const records = eventsByFingerprint.get(event.fingerprint) ?? [];
      records.push(event);
      eventsByFingerprint.set(event.fingerprint, records);
    }
    if (event.eventType === 'log' && event.fingerprint) {
      const group = groupByFingerprint.get(event.fingerprint);
      if (!group) continue;
      for (const frame of event.stackFrames) {
        const key = [frame.className, frame.methodName, frame.fileName, frame.lineNumber].join('|');
        if (!key.replace(/\|/g, '')) continue;
        const frameId = stableId('frame', key);
        const label = [frame.className, frame.methodName, frame.fileName, frame.lineNumber]
          .filter((part) => part !== null && part !== undefined)
          .join('.');
        nodes.set(frameId, { id: frameId, type: 'stack_frame', label: label || frame.raw, service: group.service });
        addEdge(edges, {
          source: group.groupId,
          target: frameId,
          type: 'shares_stack_frame',
          score: 25,
          reason: `Shares stack location ${label || frame.raw}.`,
          supportingEventIds: [eventId(event)],
        });
      }
    }
  }

  for (const marker of deployments) {
    const timestamp = validTimestamp(marker);
    const id = stableId('deployment', `${batchId}|${marker.eventKey}`);
    nodes.set(id, {
      id,
      type: 'deployment',
      label: marker.message.slice(0, 100),
      service: marker.service,
      ...(timestamp ? { timestamp: timestamp.toISOString() } : {}),
    });
    if (!timestamp) continue;
    for (const group of groups) {
      if (group.service !== marker.service || !group.firstSeen) continue;
      const difference = group.firstSeen.getTime() - timestamp.getTime();
      if (difference < 0 || difference > DEPLOYMENT_WINDOW_MS) continue;
      addEdge(edges, {
        source: id,
        target: group.groupId,
        type: 'preceded_by_deployment',
        score: 10,
        reason: `Observed after deployment of ${marker.service}; temporal association, not proof of cause.`,
        supportingEventIds: [eventId(marker), ...group.sampleEventIds],
      });
    }
  }

  const groupEvents = groups.map((group) => ({
    group,
    events: eventsByFingerprint.get(group.fingerprint) ?? [],
  }));
  for (let leftIndex = 0; leftIndex < groupEvents.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < groupEvents.length; rightIndex += 1) {
      const left = groupEvents[leftIndex];
      const right = groupEvents[rightIndex];
      if (!left || !right) continue;
      const leftTraceEvents = left.events.filter((event) => event.traceId);
      const rightTraceEvents = right.events.filter((event) => event.traceId);
      const sharedTraces = new Set(leftTraceEvents.map((event) => event.traceId));
      const traceMatches = rightTraceEvents.filter((event) => event.traceId && sharedTraces.has(event.traceId));
      if (traceMatches.length) {
        const ids = [
          ...leftTraceEvents.filter((event) => traceMatches.some((match) => match.traceId === event.traceId)),
          ...traceMatches,
        ].map(eventId);
        addEdge(edges, {
          source: left.group.groupId,
          target: right.group.groupId,
          type: 'shares_trace',
          score: 40,
          reason: 'Events in these groups appear in the same trace.',
          supportingEventIds: ids,
        });
      }

      let nearestDifference = Number.POSITIVE_INFINITY;
      let temporalRefs: string[] = [];
      for (const leftEvent of left.events) {
        const leftTime = validTimestamp(leftEvent);
        if (!leftTime) continue;
        for (const rightEvent of right.events) {
          const rightTime = validTimestamp(rightEvent);
          if (!rightTime) continue;
          const difference = Math.abs(leftTime.getTime() - rightTime.getTime());
          if (difference < nearestDifference) {
            nearestDifference = difference;
            temporalRefs = [eventId(leftEvent), eventId(rightEvent)];
          }
        }
      }
      if (nearestDifference <= TEMPORAL_WINDOW_MS) {
        addEdge(edges, {
          source: left.group.groupId,
          target: right.group.groupId,
          type: 'temporally_near',
          score: left.group.service === right.group.service ? 25 : 10,
          reason: `Observed within ${Math.round(nearestDifference / 1000)} seconds of each other; temporal proximity is not causation.`,
          supportingEventIds: temporalRefs,
        });
      }
    }
  }

  const rankedNodes = [...nodes.values()].sort((a, b) => {
    const priority = (node: GraphNode): number =>
      node.type === 'error_group' ? 0 : node.type === 'service' ? 1 : node.type === 'deployment' ? 2 : 3;
    return priority(a) - priority(b) || (b.count ?? 0) - (a.count ?? 0) || a.id.localeCompare(b.id);
  });
  const keptNodes = rankedNodes.slice(0, MAX_GRAPH_NODES);
  const keptNodeIds = new Set(keptNodes.map((node) => node.id));
  const rankedEdges = [...edges.values()]
    .filter((edge) => keptNodeIds.has(edge.source) && keptNodeIds.has(edge.target))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const keptEdges = rankedEdges.slice(0, MAX_GRAPH_EDGES);

  return {
    batchId,
    version: 1,
    algorithmVersion: CORRELATION_ALGORITHM_VERSION,
    nodes: keptNodes,
    edges: keptEdges,
    truncated: rankedNodes.length > MAX_GRAPH_NODES || rankedEdges.length > MAX_GRAPH_EDGES,
    generatedAt: generatedAt.toISOString(),
  };
}
