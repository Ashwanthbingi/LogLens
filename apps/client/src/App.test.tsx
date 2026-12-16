// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './App'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.history.replaceState({}, '', '/')
})

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('LogLens dashboard', () => {
  it('renders the dashboard and accepts a valid degraded health response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const path = String(input)
        if (path === '/api/health') {
          return jsonResponse(503, { status: 'degraded', mongo: 'up', redis: 'down' })
        }
        if (path === '/api/batches') return jsonResponse(200, { items: [] })
        return jsonResponse(404, {
          error: { code: 'NOT_FOUND', message: 'Not found.', requestId: 'test', details: [] },
        })
      }),
    )

    render(<App />)

    expect(await screen.findByText('API degraded · Mongo up · Redis down')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Investigate log evidence' })).toBeTruthy()
    expect(await screen.findByText('No batches yet')).toBeTruthy()
  })

  it('does not expose unexpected response text in the dashboard error state', async () => {
    const secretText = 'database-password-and-stack-details'
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === '/api/health') {
          return jsonResponse(500, {
            error: {
              code: 'INTERNAL_SERVER_ERROR',
              message: 'Unexpected server error',
              requestId: 'test-request',
              details: [],
            },
          })
        }
        return new Response(secretText, { status: 502, headers: { 'Content-Type': 'text/plain' } })
      }),
    )

    render(<App />)

    expect(await screen.findByText('The server returned an invalid response.')).toBeTruthy()
    expect(screen.queryByText(secretText)).toBeNull()
  })

  it('renders the architecture, responsibilities, and synthetic demo page', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(200, { status: 'ok', mongo: 'up', redis: 'up' })),
    )
    window.history.pushState({}, '', '/architecture-demo')

    render(<App />)

    expect(screen.getByRole('heading', { name: 'Architecture & Demo' })).toBeTruthy()
    expect(screen.getByRole('group', { name: /Architecture diagram/ })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Investigation workflow' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Deterministic pipeline' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'AI provider' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Open dashboard' }).getAttribute('href')).toBe('/')
    expect(screen.getByRole('img', { name: /Evidence graph from the synthetic/ })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Watch 16-second browser walkthrough' })).toBeTruthy()
    expect(await screen.findByText('API healthy · Mongo up · Redis up')).toBeTruthy()
  })
})
