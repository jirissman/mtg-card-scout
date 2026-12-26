import { afterEach, expect, test, vi } from 'vitest';
import { createOwnerAuth, isOwnerSession, issueOwnerSession, SESSION_SECONDS } from '#lib/server/session.ts';

const owner = createOwnerAuth('Owner@Example.test', 'a'.repeat(32));

afterEach(() => {
  vi.useRealTimers();
});

test('an owner session is accepted until it expires', async () => {
  vi.useFakeTimers({ now: new Date('2026-01-01T00:00:00Z') });
  const token = await issueOwnerSession('owner@example.test', owner);
  expect(await isOwnerSession(token, owner)).toBe(true);

  vi.setSystemTime(Date.now() + SESSION_SECONDS * 1000 + 1000);
  expect(await isOwnerSession(token, owner)).toBe(false);
});

test('sessions that are tampered with, signed by another key, or for another email are rejected', async () => {
  const token = await issueOwnerSession('owner@example.test', owner);
  const [header, , signature] = token.split('.');
  const forgedPayload = Buffer.from(JSON.stringify({ email: 'owner@example.test', exp: 9_999_999_999 })).toString('base64url');

  expect(await isOwnerSession(`${header}.${forgedPayload}.${signature}`, owner)).toBe(false);
  expect(await isOwnerSession(token, createOwnerAuth('owner@example.test', 'b'.repeat(32)))).toBe(false);
  expect(await isOwnerSession(await issueOwnerSession('guest@example.test', owner), owner)).toBe(false);
  expect(await isOwnerSession('not-a-token', owner)).toBe(false);
  expect(await isOwnerSession(token, undefined)).toBe(false);
});
