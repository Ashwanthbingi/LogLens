import type { ParserType } from '@loglens/contracts';
import { parseJsonl } from './jsonl.parser.js';
import { parsePlaintext } from './plaintext.parser.js';
import type { ParseResult } from './types.js';

export * from './jsonl.parser.js';
export * from './plaintext.parser.js';
export * from './types.js';

export function parseLogBatch(parserType: ParserType, input: Buffer): ParseResult {
  return parserType === 'jsonl' ? parseJsonl(input) : parsePlaintext(input);
}
