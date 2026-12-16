import {
  DiagnosticChecksSchema,
  HypothesesSchema,
  type DiagnosticCheck,
  type EvidenceSnapshot,
  type Hypothesis,
} from '@loglens/contracts';

const MAX_HYPOTHESES_CHARS = 8_000;
const MAX_CHECKS_CHARS = 8_000;

export class InvalidInvestigationOutputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidInvestigationOutputError';
  }
}

export function validateHypotheses(value: unknown, snapshot: EvidenceSnapshot): Hypothesis[] {
  try {
    const parsed = HypothesesSchema.parse(value);
    if (JSON.stringify(parsed).length > MAX_HYPOTHESES_CHARS) {
      throw new InvalidInvestigationOutputError('Hypothesis output exceeds the configured size limit.');
    }
    const eventIds = new Set(snapshot.events.map((event) => event.eventId));
    for (const hypothesis of parsed.hypotheses) {
      const allRefs = [...hypothesis.supportingEvidence, ...hypothesis.contradictingEvidence];
      if (new Set(allRefs.map(({ eventId }) => eventId)).size !== allRefs.length) {
        throw new InvalidInvestigationOutputError('Hypothesis output contains duplicate evidence references.');
      }
      if (allRefs.some(({ eventId }) => !eventIds.has(eventId))) {
        throw new InvalidInvestigationOutputError('Hypothesis output references an event outside the saved snapshot.');
      }
    }
    return parsed.hypotheses;
  } catch (error) {
    if (error instanceof InvalidInvestigationOutputError) throw error;
    throw new InvalidInvestigationOutputError('Hypothesis output did not match the required schema.');
  }
}

export function validateDiagnosticChecks(value: unknown, hypotheses: readonly Hypothesis[]): DiagnosticCheck[] {
  try {
    const parsed = DiagnosticChecksSchema.parse(value);
    if (JSON.stringify(parsed).length > MAX_CHECKS_CHARS) {
      throw new InvalidInvestigationOutputError('Diagnostic-check output exceeds the configured size limit.');
    }
    const hypothesisIds = new Set(hypotheses.map(({ id }) => id));
    if (parsed.checks.some(({ hypothesisId }) => !hypothesisIds.has(hypothesisId))) {
      throw new InvalidInvestigationOutputError('Diagnostic-check output references an unknown hypothesis.');
    }
    return parsed.checks;
  } catch (error) {
    if (error instanceof InvalidInvestigationOutputError) throw error;
    throw new InvalidInvestigationOutputError('Diagnostic-check output did not match the required schema.');
  }
}
