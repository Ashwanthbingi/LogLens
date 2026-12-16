import {
  HealthResultSchema,
  SafeErrorSchema,
  type HealthResult,
} from '@loglens/contracts'

export class ApiClientError extends Error {
  readonly code: string
  readonly requestId?: string

  constructor(
    message: string,
    code: string,
    requestId?: string,
  ) {
    super(message)
    this.name = 'ApiClientError'
    this.code = code
    this.requestId = requestId
  }
}

export async function getHealth(): Promise<HealthResult> {
  let response: Response
  try {
    response = await fetch('/api/health')
  } catch {
    throw new ApiClientError(
      'Unable to connect to the server. Please try again.',
      'NETWORK_ERROR',
    )
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new ApiClientError(
      'The server returned an invalid response.',
      'INVALID_RESPONSE',
    )
  }

  const healthResult = HealthResultSchema.safeParse(payload)
  if (
    healthResult.success &&
    ((response.status === 200 && healthResult.data.status === 'ok') ||
      (response.status === 503 && healthResult.data.status === 'degraded'))
  ) {
    return healthResult.data
  }

  const safeError = SafeErrorSchema.safeParse(payload)
  if (safeError.success) {
    throw new ApiClientError(
      safeError.data.error.message,
      safeError.data.error.code,
      safeError.data.error.requestId,
    )
  }

  throw new ApiClientError(
    'Unable to retrieve server health. Please try again.',
    'INVALID_RESPONSE',
  )
}
