import { describe, expect, it } from 'vitest';
import type { EvidenceSnapshot, Hypothesis } from '@loglens/contracts';
import { validateDiagnosticChecks, validateHypotheses } from './validateOutput.js';

const snapshot: EvidenceSnapshot = {
  snapshotVersion: '1',
  selectionAlgorithmVersion: 'evidence-v1',
  batchId: 'batch-1',
  incidentId: 'incident-1',
  targetGroupIds: ['group-1'],
  graphVersion: 1,
  generatedAt: '2026-12-16T00:00:00.000Z',
  summaryMetrics: { targetGroupCount: 2, baselineCount: 1, timeWindow: '30m' },
  events: [
    {
      eventId: 'batch-1:1',
      timestamp: '2026-12-16T00:00:00.000Z',
      service: 'api',
      level: 'ERROR',
      message: 'connection failed',
      selectionReasons: ['target-group'],
    },
  ],
  relationships: [],
  omittedEvidenceCounts: { events: 0, edges: 0 },
};

const hypothesis: Hypothesis = {
  id: 'H1',
  statement: 'The observed service error may reflect an upstream dependency issue.',
  evidenceStrength: 'medium',
  supportingEvidence: [{ eventId: 'batch-1:1', reason: 'The event records the selected failure.' }],
  contradictingEvidence: [],
  unknowns: ['Independent dependency status is not in the snapshot.'],
};

describe('investigation output validation', () => {
  it('accepts only snapshot event references and strict output shapes', () => {
    expect(validateHypotheses({ hypotheses: [hypothesis] }, snapshot)).toEqual([hypothesis]);
    expect(() =>
      validateHypotheses(
        {
          hypotheses: [{ ...hypothesis, supportingEvidence: [{ eventId: 'invented', reason: 'unknown' }] }],
        },
        snapshot,
      ),
    ).toThrow(/outside the saved snapshot/);
    expect(() =>
      validateHypotheses(
        {
          hypotheses: [{ ...hypothesis, unexpected: true }],
        },
        snapshot,
      ),
    ).toThrow();
  });

  it('rejects unknown hypothesis IDs and non-read-only checks', () => {
    expect(() =>
      validateDiagnosticChecks(
        {
          checks: [
            {
              hypothesisId: 'H2',
              check: 'Compare existing metrics.',
              supportsIf: 'A matching spike exists.',
              weakensIf: 'Metrics remain normal.',
              safety: 'read-only',
            },
          ],
        },
        [hypothesis],
      ),
    ).toThrow(/unknown hypothesis/);
    expect(() =>
      validateDiagnosticChecks(
        {
          checks: [
            {
              hypothesisId: 'H1',
              check: 'Restart the service.',
              supportsIf: 'Errors stop.',
              weakensIf: 'Errors continue.',
              safety: 'side-effect',
            },
          ],
        },
        [hypothesis],
      ),
    ).toThrow();
  });
});
