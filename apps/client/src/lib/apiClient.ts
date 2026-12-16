import {
  BatchListSchema,
  BatchSummarySchema,
  BatchUploadResponseSchema,
  CorrelationGraphSchema,
  ErrorGroupListSchema,
  EventPageSchema,
  HealthResultSchema,
  IncidentSchema,
  InvestigationListSchema,
  InvestigationRunSchema,
  SafeErrorSchema,
  type BatchList,
  type BatchSummary,
  type BatchUploadResponse,
  type CorrelationGraph,
  type ErrorGroupList,
  type EventPage,
  type HealthResult,
  type Incident,
  type InvestigationList,
  type InvestigationRun,
  type IncidentStatus,
  type ParserType,
} from '@loglens/contracts'
import type { ZodType } from 'zod'

export class ApiClientError extends Error {
  readonly code: string
  readonly requestId?: string

  constructor(message: string, code: string, requestId?: string) {
    super(message)
    this.name = 'ApiClientError'
    this.code = code
    this.requestId = requestId
  }
}

async function getResponse(path: string, init?: RequestInit): Promise<{ response: Response; payload: unknown }> {
  let response: Response
  try {
    response = await fetch(path, init)
  } catch {
    throw new ApiClientError('Unable to connect to the server. Please try again.', 'NETWORK_ERROR')
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new ApiClientError('The server returned an invalid response.', 'INVALID_RESPONSE')
  }
  return { response, payload }
}

function throwSafeError(payload: unknown): never {
  const parsed = SafeErrorSchema.safeParse(payload)
  if (parsed.success) {
    throw new ApiClientError(parsed.data.error.message, parsed.data.error.code, parsed.data.error.requestId)
  }
  throw new ApiClientError('The request could not be completed. Please try again.', 'INVALID_RESPONSE')
}

async function requestJson<T>(path: string, schema: ZodType<T>, init?: RequestInit): Promise<T> {
  const { response, payload } = await getResponse(path, init)
  if (!response.ok) throwSafeError(payload)
  const parsed = schema.safeParse(payload)
  if (!parsed.success) throw new ApiClientError('The server returned an invalid response.', 'INVALID_RESPONSE')
  return parsed.data
}

function jsonBody(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }
}

export async function getHealth(): Promise<HealthResult> {
  const { response, payload } = await getResponse('/api/health')
  const result = HealthResultSchema.safeParse(payload)
  if (
    result.success &&
    ((response.status === 200 && result.data.status === 'ok') ||
      (response.status === 503 && result.data.status === 'degraded'))
  ) {
    return result.data
  }
  throwSafeError(payload)
}

export async function listBatches(): Promise<BatchList> {
  return requestJson('/api/batches', BatchListSchema)
}

export async function uploadBatch(
  file: File,
  parserType: ParserType,
  deploymentMarkers?: string,
): Promise<BatchUploadResponse> {
  const body = new FormData()
  body.set('file', file)
  body.set('parserType', parserType)
  if (deploymentMarkers?.trim()) body.set('deploymentMarkers', deploymentMarkers)
  return requestJson('/api/batches', BatchUploadResponseSchema, { method: 'POST', body })
}

export async function getBatch(batchId: string): Promise<BatchSummary> {
  return requestJson(`/api/batches/${encodeURIComponent(batchId)}`, BatchSummarySchema)
}

export async function getErrorGroups(batchId: string): Promise<ErrorGroupList> {
  return requestJson(`/api/batches/${encodeURIComponent(batchId)}/groups`, ErrorGroupListSchema)
}

export async function getCorrelationGraph(batchId: string): Promise<CorrelationGraph> {
  return requestJson(`/api/batches/${encodeURIComponent(batchId)}/graph`, CorrelationGraphSchema)
}

export async function getEvents(
  batchId: string,
  options: {
    cursor?: string
    limit?: number
    level?: string
    service?: string
    groupId?: string
  } = {},
): Promise<EventPage> {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(options)) {
    if (value !== undefined && value !== '') params.set(key, String(value))
  }
  const query = params.size > 0 ? `?${params.toString()}` : ''
  return requestJson(`/api/batches/${encodeURIComponent(batchId)}/events${query}`, EventPageSchema)
}

export async function deleteBatch(batchId: string): Promise<void> {
  const { response, payload } = await getResponse(`/api/batches/${encodeURIComponent(batchId)}`, { method: 'DELETE' })
  if (!response.ok) throwSafeError(payload)
}

export async function createIncident(input: {
  batchId: string
  title: string
  selectedGroupIds: string[]
}): Promise<Incident> {
  return requestJson('/api/incidents', IncidentSchema, jsonBody('POST', input))
}

export async function getIncident(incidentId: string): Promise<Incident> {
  return requestJson(`/api/incidents/${encodeURIComponent(incidentId)}`, IncidentSchema)
}

export async function updateIncidentStatus(incidentId: string, status: IncidentStatus): Promise<Incident> {
  return requestJson(
    `/api/incidents/${encodeURIComponent(incidentId)}/status`,
    IncidentSchema,
    jsonBody('PATCH', { status }),
  )
}

export async function createInvestigation(incidentId: string, targetGroupIds?: string[]): Promise<InvestigationRun> {
  return requestJson(
    `/api/incidents/${encodeURIComponent(incidentId)}/investigations`,
    InvestigationRunSchema,
    jsonBody('POST', targetGroupIds ? { targetGroupIds } : {}),
  )
}

export async function listInvestigations(incidentId: string): Promise<InvestigationList> {
  return requestJson(`/api/incidents/${encodeURIComponent(incidentId)}/investigations`, InvestigationListSchema)
}

export async function getInvestigation(investigationId: string): Promise<InvestigationRun> {
  return requestJson(`/api/investigations/${encodeURIComponent(investigationId)}`, InvestigationRunSchema)
}
