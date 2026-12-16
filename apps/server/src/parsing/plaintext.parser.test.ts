import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parsePlaintext } from './plaintext.parser.js';

function fixture(name: string): Buffer {
  return readFileSync(new URL(`../../test/fixtures/${name}`, import.meta.url));
}

describe('parsePlaintext', () => {
  it('groups continuations and preserves physical line ranges', () => {
    const result = parsePlaintext(fixture('multiline.log'));

    expect(result.totalLines).toBe(5);
    expect(result.acceptedEvents).toHaveLength(2);
    expect(result.acceptedEvents[0]).toMatchObject({
      sourceRecordIndex: 1,
      sourceLineStart: 1,
      sourceLineEnd: 3,
      message: 'request failed\n  java.lang.IllegalStateException: bad request\n\tat com.loglens.Api.handle(Api.java:84)',
      stackLines: [
        'java.lang.IllegalStateException: bad request',
        'at com.loglens.Api.handle(Api.java:84)',
      ],
    });
    expect(result.acceptedEvents[1]?.sourceLineStart).toBe(5);
  });

  it('supports a BOM and CRLF line endings', () => {
    const result = parsePlaintext(
      Buffer.from(
        '\uFEFF2026-12-16T09:00:00Z INFO [api] LogLens.Api - started\r\n\tat com.loglens.Api.run(Api.java:7)\r\n',
      ),
    );

    expect(result.totalLines).toBe(2);
    expect(result.malformedRecords).toBe(0);
    expect(result.acceptedEvents[0]).toMatchObject({
      sourceLineStart: 1,
      sourceLineEnd: 2,
      service: 'api',
    });
  });

  it('counts orphan continuation lines as malformed', () => {
    const result = parsePlaintext(fixture('orphan-continuation.log'));

    expect(result.acceptedEvents).toHaveLength(0);
    expect(result.malformedRecords).toBe(1);
    expect(result.diagnostics).toEqual([{ sourceLine: 1, code: 'ORPHAN_CONTINUATION' }]);
  });

  it('requires a bracketed service and a non-empty message', () => {
    const result = parsePlaintext(
      Buffer.from(
        '2026-12-16T09:00:00Z INFO LogLens.Api - no service\n2026-12-16T09:01:00Z INFO [api] LogLens.Api - \n2026-12-16T09:02:00Z INFO [   ] LogLens.Api - empty service\n',
      ),
    );

    expect(result.acceptedEvents).toHaveLength(0);
    expect(result.malformedRecords).toBe(3);
  });

  it('counts overlong physical lines before parsing them', () => {
    const result = parsePlaintext(
      Buffer.from(`2026-12-16T09:00:00Z INFO [api] LogLens.Api - ${'x'.repeat(16 * 1024)}\n`),
    );

    expect(result.acceptedEvents).toHaveLength(0);
    expect(result.malformedRecords).toBe(1);
    expect(result.diagnostics[0]?.code).toBe('LINE_TOO_LONG');
  });
});
