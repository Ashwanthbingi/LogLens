import pino from 'pino';
import type { AppConfig } from './config.js';

export function createLogger(logLevel: AppConfig['logLevel']) {
  return pino({ level: logLevel });
}
