import { describe, expect, it } from 'vitest';
import { MAX_MESSAGE_BYTES, parseClientMessage } from './index.ts';

describe('parseClientMessage', () => {
  it('accepts valid messages', () => {
    expect(parseClientMessage('{"t":"ping","n":3}')).toEqual({ t: 'ping', n: 3 });
    expect(parseClientMessage('{"t":"hello","protocol":1}')).toEqual({ t: 'hello', protocol: 1 });
  });
  it('rejects unknown types, extra fields, bad JSON and oversized input', () => {
    expect(parseClientMessage('{"t":"nope"}')).toBeNull();
    expect(parseClientMessage('{"t":"ping","n":1,"evil":true}')).toBeNull();
    expect(parseClientMessage('{"t":"ping","n":-1}')).toBeNull();
    expect(parseClientMessage('not json')).toBeNull();
    expect(parseClientMessage('"' + 'x'.repeat(MAX_MESSAGE_BYTES) + '"')).toBeNull();
  });
});
