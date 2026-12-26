import { describe, expect, it } from 'vitest';
import { parseJsonObject } from '../src/lib/server/json.ts';

describe('parseJsonObject', () => {
  it('returns the fields of a JSON object', () => {
    expect(parseJsonObject('{"email":"owner@example.com"}')).toEqual({ email: 'owner@example.com' });
  });

  it.each(['not json', 'null', '[]', '["a"]', '"text"', '42', 'true'])('rejects %s', (text) => {
    expect(parseJsonObject(text)).toBeUndefined();
  });
});
