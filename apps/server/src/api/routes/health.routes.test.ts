import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../app.js';

function createTestApp(mongo: () => Promise<void>, redis: () => Promise<void>) {
  return buildApp({
    corsOrigin: 'http://localhost:5173',
    logger: { error: vi.fn() },
    healthChecks: { mongo, redis },
  });
}

describe('GET /api/health', () => {
  it('returns a healthy response when both dependencies are up', async () => {
    const app = createTestApp(
      async () => undefined,
      async () => undefined,
    );

    const response = await request(app).get('/api/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok', mongo: 'up', redis: 'up' });
  });

  it('reports MongoDB down without marking Redis down', async () => {
    const app = createTestApp(
      async () => {
        throw new Error('private database details');
      },
      async () => undefined,
    );

    const response = await request(app).get('/api/health');

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ status: 'degraded', mongo: 'down', redis: 'up' });
  });

  it('reports Redis down without marking MongoDB down', async () => {
    const app = createTestApp(
      async () => undefined,
      async () => Promise.reject(new Error('private redis details')),
    );

    const response = await request(app).get('/api/health');

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ status: 'degraded', mongo: 'up', redis: 'down' });
  });

  it('treats a health check that exceeds its timeout as down', async () => {
    const app = createTestApp(
      () => new Promise<void>(() => undefined),
      async () => undefined,
    );

    const response = await request(app).get('/api/health');

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ status: 'degraded', mongo: 'down', redis: 'up' });
  });

  it('returns a safe not-found error', async () => {
    const app = createTestApp(
      async () => undefined,
      async () => undefined,
    );

    const response = await request(app).get('/api/missing');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found',
        requestId: expect.any(String),
        details: [],
      },
    });
    expect(response.headers['x-request-id']).toBe(response.body.error.requestId);
  });

  it('does not expose malformed request parser errors', async () => {
    const app = createTestApp(
      async () => undefined,
      async () => undefined,
    );

    const response = await request(app).post('/api/health').set('Content-Type', 'application/json').send('{');

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Unexpected server error',
        requestId: expect.any(String),
        details: [],
      },
    });
    expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
    expect(response.text).not.toContain('private');
    expect(response.text).not.toContain('SyntaxError');
  });
});
