import { afterEach, describe, expect, it, vi } from 'vitest';
import { EvidenceSnapshotSchema } from '@loglens/contracts';
import { OpenAIInvestigationProvider, ProviderRequestError } from './investigationProvider.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

const snapshot = EvidenceSnapshotSchema.parse({
  snapshotVersion: '1',
  selectionAlgorithmVersion: 'test-v1',
  batchId: 'batch-test',
  incidentId: 'incident-test',
  targetGroupIds: ['group-test'],
  graphVersion: 1,
  generatedAt: '2026-12-16T10:00:00.000Z',
  summaryMetrics: { targetGroupCount: 1, baselineCount: 0, timeWindow: 'test window' },
  events: [],
  relationships: [],
  omittedEvidenceCounts: { events: 0, edges: 0 },
});

describe('OpenAI investigation provider transport', () => {
  it('sends a bounded structured request through the mocked fetch and parses JSON output', async () => {
    const output = { hypotheses: [{ id: 'H1' }] };
    const fetchMock = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(output) } }],
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new OpenAIInvestigationProvider('unit-test-key', 'test-model', 1000);
    await expect(provider.generateHypotheses({ snapshot })).resolves.toEqual(output);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call = fetchMock.mock.calls[0];
    expect(call?.[0]).toBe('https://api.openai.com/v1/chat/completions');
    expect(new Headers(call?.[1]?.headers).get('authorization')).toBe('Bearer unit-test-key');
    const body = JSON.parse(String(call?.[1]?.body)) as {
      model: string;
      response_format: { type: string };
      messages: Array<{ role: string; content: string }>;
    };
    expect(body.model).toBe('test-model');
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages[1]?.content).toContain('"batchId":"batch-test"');
  });

  it('maps mocked provider authorization errors to a safe error without response details', async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ error: { message: 'provider-private-response' } }), { status: 401 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new OpenAIInvestigationProvider('unit-test-key', 'test-model', 1000);
    await expect(provider.generateHypotheses({ snapshot })).rejects.toMatchObject<Partial<ProviderRequestError>>({
      code: 'AI_PROVIDER_AUTH_FAILED',
      retryable: false,
      message: 'Investigation provider request failed.',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
