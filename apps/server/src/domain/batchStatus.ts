import type { BatchStatus } from '@loglens/contracts';

const allowedTransitions: Record<BatchStatus, readonly BatchStatus[]> = {
  queued: ['parsing', 'failed'],
  parsing: ['correlating', 'completed', 'partial', 'failed'],
  correlating: ['completed', 'partial', 'failed'],
  completed: [],
  partial: [],
  failed: [],
};

export function canTransitionBatchStatus(from: BatchStatus, to: BatchStatus): boolean {
  return allowedTransitions[from].includes(to);
}
