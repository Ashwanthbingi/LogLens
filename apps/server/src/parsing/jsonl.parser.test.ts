import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseJsonl } from './jsonl.parser.js';

function fixture(name: string): Buffer {
  return readFileSync(new URL(`../../test/fixtures/${name}`, import.meta.url));
}

describe('parseJsonl', () => {
  it('parses valid JSON object lines', () => {
    const result = parseJsonl(fixture('valid.jsonl'));

    expect(result.totalLines).toBe(1);
    expect(result.malformedRecords).toBe(0);
    expect(result.acceptedEvents).toMatchObject([
      {
        sourceRecordIndex: 1,
        sourceLineStart: 1,
        sourceLineEnd: 1,
        service: 'api',
        message: 'server started',
      },
    ]);
  });

  it('supports canonical snake-case trace IDs, exception strings and stack arrays', () => {
    const [record] = parseJsonl(fixture('aliases.jsonl')).acceptedEvents;

    expect(record).toMatchObject({
      timestamp: '2026-12-16T09:01:00+05:30',
      level: 'WARNING',
      service: 'worker',
      message: 'job complete',
      traceId: 'trace-123',
      spanId: 'span-456',
      exceptionType: 'java.lang.IllegalStateException',
      stackLines: ['at com.loglens.Worker.run(Worker.java:84)'],
    });
  });

  it('retains camel-case trace ID aliases', () => {
    const result = parseJsonl(
      Buffer.from('{"message":"job complete","traceId":"trace-camel","spanId":"span-camel"}'),
    );

    expect(result.acceptedEvents).toMatchObject([
      { traceId: 'trace-camel', spanId: 'span-camel' },
    ]);
  });

  it('counts invalid JSON, non-object records and invalid field shapes', () => {
    const result = parseJsonl(fixture('malformed.jsonl'));

    expect(result.acceptedEvents).toHaveLength(0);
    expect(result.malformedRecords).toBe(3);
    expect(result.diagnostics.map(({ code }) => code)).toEqual([
      'INVALID_JSON',
      'NON_OBJECT_RECORD',
      'INVALID_RECORD_SHAPE',
    ]);
  });

  it('skips blank lines while preserving physical line numbers', () => {
    const result = parseJsonl(
      Buffer.from('\n{"message":"first"}\n\n{"message":"second"}\n'),
    );

    expect(result.totalLines).toBe(4);
    expect(result.acceptedEvents.map(({ sourceRecordIndex }) => sourceRecordIndex)).toEqual([2, 4]);
  });

  it('counts overlong lines and caps diagnostics at 25 samples', () => {
    const overlong = `${' '.repeat(16 * 1024 + 1)}\n`;
    const invalidRows = Array.from({ length: 30 }, () => 'not-json').join('\n');
    const result = parseJsonl(Buffer.from(`${overlong}${invalidRows}`));

    expect(result.malformedRecords).toBe(31);
    expect(result.diagnostics).toHaveLength(25);
    expect(result.diagnostics[0]).toEqual({ sourceLine: 1, code: 'LINE_TOO_LONG' });
  });

  it('stops accepting events after 10,000 rows', () => {
    const input = `${'{"message":"ok"}\n'.repeat(10_001)}`;
    const result = parseJsonl(Buffer.from(input));

    expect(result.totalLines).toBe(10_001);
    expect(result.acceptedEvents).toHaveLength(10_000);
    expect(result.diagnostics).toContainEqual({ sourceLine: 10_001, code: 'EVENT_LIMIT_REACHED' });
  });
});
