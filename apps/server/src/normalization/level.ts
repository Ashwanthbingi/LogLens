import type { Level } from '@loglens/contracts';

export function normalizeLevel(value: unknown): Level {
  if (typeof value !== 'string') {
    return 'UNKNOWN';
  }

  switch (value.trim().toUpperCase()) {
    case 'TRACE':
      return 'TRACE';
    case 'DEBUG':
      return 'DEBUG';
    case 'INFO':
      return 'INFO';
    case 'WARN':
    case 'WARNING':
      return 'WARN';
    case 'ERROR':
    case 'SEVERE':
      return 'ERROR';
    case 'FATAL':
    case 'CRITICAL':
      return 'FATAL';
    default:
      return 'UNKNOWN';
  }
}
