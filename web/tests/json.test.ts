import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseJson } from '../src/lib/server/json.ts';

const Claims = z.object({ email: z.string() });

describe('parseJson', () => {
  it('returns the schema fields and drops unknown keys', () => {
    expect(parseJson(Claims, '{"email":"owner@example.com","extra":1}')).toEqual({ email: 'owner@example.com' });
  });

  it.each(['not json', 'null', '[]', '"text"', '{}', '{"email":42}'])('rejects %s', (text) => {
    expect(parseJson(Claims, text)).toBeUndefined();
  });
});
