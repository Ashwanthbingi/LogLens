import { z } from 'zod';
import { BatchStatusSchema, EventTypeSchema, IncidentStatusSchema, LevelSchema, ParserTypeSchema } from './enums.js';
import { StackFrameSchema } from './event.js';

export const BatchStatsSchema = z
  .object({
    totalLines: z.number().int().nonnegative(),
    acceptedEvents: z.number().int().nonnegative(),
    malformedRecords: z.number().int().nonnegative(),
    errorGroups: z.number().int().nonnegative(),
    redactedFields: z.number().int().nonnegative(),
    deploymentMarkerCount: z.number().int().nonnegative(),
  })
  .strict();

export const BatchSummarySchema = z
  .object({
    batchId: z.string().min(1),
    status: BatchStatusSchema,
    parserType: ParserTypeSchema,
    byteLength: z.number().int().nonnegative(),
    stats: BatchStatsSchema,
    diagnostics: z
      .array(
        z
          .object({
            sourceLine: z.number().int().positive(),
            code: z.string().min(1),
          })
          .strict(),
      )
      .max(25),
    errorCode: z.string().optional(),
    createdAt: z.iso.datetime(),
  })
  .strict();
export const BatchListSchema = z
  .object({
    items: z.array(BatchSummarySchema).max(50),
  })
  .strict();

export const EventSummarySchema = z
  .object({
    eventId: z.string().min(1),
    sourceRecordIndex: z.number().int().positive(),
    sourceLineStart: z.number().int().positive().optional(),
    sourceLineEnd: z.number().int().positive().optional(),
    timestamp: z.iso.datetime().nullable(),
    timestampStatus: z.enum(['valid', 'missing', 'invalid']),
    eventType: EventTypeSchema,
    level: LevelSchema,
    service: z.string().min(1),
    logger: z.string().min(1),
    message: z.string(),
    traceId: z.string().optional(),
    spanId: z.string().optional(),
    exceptionType: z.string().optional(),
    stackFrames: z.array(StackFrameSchema),
    fingerprint: z.string().optional(),
    errorGroupId: z.string().optional(),
  })
  .strict();

export const EventPageSchema = z
  .object({
    batchId: z.string().min(1),
    items: z.array(EventSummarySchema).max(100),
    nextCursor: z.string().optional(),
    total: z.number().int().nonnegative(),
  })
  .strict();

export const ErrorGroupSchema = z
  .object({
    groupId: z.string().min(1),
    batchId: z.string().min(1),
    fingerprint: z.string().min(1),
    algorithmVersion: z.string().min(1),
    service: z.string().min(1),
    exceptionType: z.string().optional(),
    messageTemplate: z.string(),
    severity: LevelSchema,
    count: z.number().int().positive(),
    firstSeen: z.iso.datetime().nullable(),
    lastSeen: z.iso.datetime().nullable(),
    sampleEventIds: z.array(z.string().min(1)).max(5),
  })
  .strict();

export const ErrorGroupListSchema = z
  .object({
    batchId: z.string().min(1),
    items: z.array(ErrorGroupSchema),
  })
  .strict();

export const GraphNodeSchema = z
  .object({
    id: z.string().min(1),
    type: z.enum(['error_group', 'service', 'deployment', 'stack_frame']),
    label: z.string().min(1),
    groupId: z.string().optional(),
    service: z.string().optional(),
    count: z.number().int().nonnegative().optional(),
    timestamp: z.iso.datetime().optional(),
  })
  .strict();

export const GraphEdgeSchema = z
  .object({
    id: z.string().min(1),
    source: z.string().min(1),
    target: z.string().min(1),
    type: z.enum([
      'belongs_to_service',
      'shares_stack_frame',
      'shares_trace',
      'temporally_near',
      'preceded_by_deployment',
    ]),
    score: z.number().int().min(0).max(100),
    reason: z.string().min(1),
    supportingEventIds: z.array(z.string().min(1)).max(25),
  })
  .strict();

export const CorrelationGraphSchema = z
  .object({
    batchId: z.string().min(1),
    version: z.number().int().positive(),
    algorithmVersion: z.string().min(1),
    nodes: z.array(GraphNodeSchema).max(100),
    edges: z.array(GraphEdgeSchema).max(250),
    truncated: z.boolean(),
    generatedAt: z.iso.datetime(),
  })
  .strict();

export const IncidentSchema = z
  .object({
    incidentId: z.string().min(1),
    batchId: z.string().min(1),
    title: z.string().min(1).max(160),
    selectedGroupIds: z.array(z.string().min(1)).min(1).max(20),
    status: IncidentStatusSchema,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .strict();

export const IncidentCreateSchema = z
  .object({
    batchId: z.string().min(1),
    title: z.string().trim().min(1).max(160),
    selectedGroupIds: z.array(z.string().min(1)).min(1).max(20),
  })
  .strict();

export const IncidentStatusUpdateSchema = z
  .object({
    status: IncidentStatusSchema,
  })
  .strict();
export const InvestigationStartSchema = z
  .object({
    targetGroupIds: z.array(z.string().min(1)).min(1).max(20).optional(),
  })
  .strict();

export const SnapshotEventSchema = z
  .object({
    eventId: z.string().min(1),
    timestamp: z.iso.datetime().nullable(),
    service: z.string().min(1),
    level: LevelSchema,
    message: z.string().max(2000),
    sourceLineStart: z.number().int().positive().optional(),
    sourceLineEnd: z.number().int().positive().optional(),
    selectionReasons: z.array(z.string().min(1)).min(1).max(5),
  })
  .strict();

export const EvidenceSnapshotSchema = z
  .object({
    snapshotVersion: z.literal('1'),
    selectionAlgorithmVersion: z.string().min(1),
    batchId: z.string().min(1),
    incidentId: z.string().min(1),
    targetGroupIds: z.array(z.string().min(1)).min(1).max(20),
    graphVersion: z.number().int().positive(),
    generatedAt: z.iso.datetime(),
    summaryMetrics: z
      .object({
        targetGroupCount: z.number().int().nonnegative(),
        baselineCount: z.number().int().nonnegative(),
        timeWindow: z.string().min(1).max(120),
      })
      .strict(),
    events: z.array(SnapshotEventSchema).max(40),
    relationships: z.array(GraphEdgeSchema).max(250),
    omittedEvidenceCounts: z
      .object({
        events: z.number().int().nonnegative(),
        edges: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();

export const EvidenceStrengthSchema = z.enum(['low', 'medium', 'high']);
export const EvidenceReferenceSchema = z
  .object({
    eventId: z.string().min(1),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

export const HypothesisSchema = z
  .object({
    id: z.string().regex(/^H[1-3]$/),
    statement: z.string().trim().min(1).max(1000),
    evidenceStrength: EvidenceStrengthSchema,
    supportingEvidence: z.array(EvidenceReferenceSchema).max(10),
    contradictingEvidence: z.array(EvidenceReferenceSchema).max(10),
    unknowns: z.array(z.string().trim().min(1).max(500)).max(10),
  })
  .strict();

export const HypothesesSchema = z
  .object({
    hypotheses: z.array(HypothesisSchema).min(1).max(3),
  })
  .strict()
  .superRefine(({ hypotheses }, context) => {
    const ids = hypotheses.map(({ id }) => id);
    if (new Set(ids).size !== ids.length) {
      context.addIssue({ code: 'custom', message: 'Hypothesis IDs must be unique.' });
    }
  });

export const DiagnosticCheckSchema = z
  .object({
    hypothesisId: z.string().regex(/^H[1-3]$/),
    check: z.string().trim().min(1).max(1000),
    supportsIf: z.string().trim().min(1).max(500),
    weakensIf: z.string().trim().min(1).max(500),
    safety: z.literal('read-only'),
  })
  .strict();

export const DiagnosticChecksSchema = z
  .object({
    checks: z.array(DiagnosticCheckSchema).min(1).max(15),
  })
  .strict();

export const InvestigationStatusSchema = z.enum(['queued', 'running', 'completed', 'failed']);
export const InvestigationStageSchema = z.enum(['snapshot', 'hypotheses', 'checks', 'validation', 'complete']);

export const InvestigationRunSchema = z
  .object({
    investigationId: z.string().min(1),
    incidentId: z.string().min(1),
    batchId: z.string().min(1),
    status: InvestigationStatusSchema,
    stage: InvestigationStageSchema,
    snapshot: EvidenceSnapshotSchema.optional(),
    hypotheses: z.array(HypothesisSchema).optional(),
    diagnosticChecks: z.array(DiagnosticCheckSchema).optional(),
    provider: z.string().optional(),
    model: z.string().optional(),
    errorCode: z.string().optional(),
    createdAt: z.iso.datetime(),
    completedAt: z.iso.datetime().optional(),
  })
  .strict();

export const InvestigationListSchema = z
  .object({
    incidentId: z.string().min(1),
    items: z.array(InvestigationRunSchema),
  })
  .strict();

export type BatchStats = z.infer<typeof BatchStatsSchema>;
export type BatchSummary = z.infer<typeof BatchSummarySchema>;
export type BatchList = z.infer<typeof BatchListSchema>;
export type EventSummary = z.infer<typeof EventSummarySchema>;
export type EventPage = z.infer<typeof EventPageSchema>;
export type ErrorGroup = z.infer<typeof ErrorGroupSchema>;
export type ErrorGroupList = z.infer<typeof ErrorGroupListSchema>;
export type GraphNode = z.infer<typeof GraphNodeSchema>;
export type GraphEdge = z.infer<typeof GraphEdgeSchema>;
export type CorrelationGraph = z.infer<typeof CorrelationGraphSchema>;
export type Incident = z.infer<typeof IncidentSchema>;
export type EvidenceSnapshot = z.infer<typeof EvidenceSnapshotSchema>;
export type Hypothesis = z.infer<typeof HypothesisSchema>;
export type DiagnosticCheck = z.infer<typeof DiagnosticCheckSchema>;
export type InvestigationRun = z.infer<typeof InvestigationRunSchema>;
export type InvestigationList = z.infer<typeof InvestigationListSchema>;
