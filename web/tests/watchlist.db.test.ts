import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { LoginTicket, OAuth2Client, type GetTokenOptions, type TokenPayload } from 'google-auth-library';
import pg from 'pg';
import { expect, onTestFinished, test, vi, type MockInstance } from 'vitest';
import { startApp } from './http.ts';

test('a verified owner sees the latest persisted Evaluation per deck and card after reload', async () => {
  const testDatabaseUrl = process.env.TEST_DATABASE_URL;
  if (!testDatabaseUrl) throw new Error('set TEST_DATABASE_URL to a disposable Postgres database (npm run db:test-server)');
  const schema = `watchlist_test_${randomUUID().replaceAll('-', '')}`;
  const dbUrl = new URL(testDatabaseUrl);
  const db = new pg.Client({ connectionString: dbUrl.href });
  await db.connect();
  onTestFinished(async () => {
    try {
      await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    } finally {
      await db.end();
    }
  });
  await db.query(`CREATE SCHEMA ${schema}`);
  await db.query(`SET search_path TO ${schema}`);
  await db.query(await readFile(new URL('../../db/schema.sql', import.meta.url), 'utf8'));
  await db.query(`
    INSERT INTO evaluations (
      deck_id, deck_name, card_id, card_name, gameplay_revision, rubric_hash, provider, model,
      chaff_check, bucket, pivot, score, summary, unverified, confirmed_at
    ) VALUES
      ('deck-a', 'Artifact Workshop', 'card-1', 'Old card name', 'old', 'rubric', 'test', 'fixture',
       'Old bear case', 'Skip', false, 3, 'Old summary', true, '2026-01-01T00:00:00Z'),
      ('deck-a', 'Artifact Workshop', 'card-1', 'Scrap Trawler', 'latest', 'rubric', 'test', 'fixture',
       'Three mana is crowded.', 'Sleeper', false, 7, 'Fixture summary', true, '2026-02-01T00:00:00Z'),
      ('deck-b', 'Graveyard Workshop', 'card-1', 'Scrap Trawler', 'latest', 'rubric', 'test', 'fixture',
       'Needs a sacrifice outlet.', 'Staple', false, 8, 'Fixture summary', false, '2026-02-02T00:00:00Z')
  `);

  dbUrl.searchParams.set('options', `-c search_path=${schema}`);
  process.env.DATABASE_URL = dbUrl.href;
  process.env.ALLOWED_EMAIL = 'owner@example.test';
  process.env.GOOGLE_CLIENT_ID = 'offline-client-id';
  process.env.GOOGLE_CLIENT_SECRET = 'offline-client-secret';
  process.env.SESSION_SECRET = randomUUID() + randomUUID();
  const request = await startApp();

  const login = await request('/login');
  expect(login.status).toBe(200);
  expect(await login.text()).toMatch(/Sign in with Google/);

  async function beginSignIn() {
    const oauth = await request('/auth/google');
    expect(oauth.status).toBe(303);
    expect(oauth.headers.get('cache-control')).toBe('no-store');
    const authorization = new URL(oauth.headers.get('location') ?? '');
    expect(authorization.origin).toBe('https://accounts.google.com');
    expect(authorization.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authorization.searchParams.get('redirect_uri')).toBe(new URL('/auth/callback', oauth.url).href);
    const state = authorization.searchParams.get('state');
    const nonce = authorization.searchParams.get('nonce');
    const challenge = authorization.searchParams.get('code_challenge');
    if (!state || !nonce || !challenge) throw new Error('Google authorization URL is missing PKCE or nonce values');
    const cookie = oauth.headers.getSetCookie()[0].split(';')[0];
    return { callback: `/auth/callback?code=offline-code&state=${state}`, nonce, challenge, cookie };
  }

  // Stand in only for the two Google network operations, not the app's callback or session.
  let flow = await beginSignIn();
  const ownerClaims = (overrides: Partial<TokenPayload> = {}): TokenPayload => ({
    iss: 'https://accounts.google.com', sub: 'owner', aud: 'offline-client-id', iat: 0, exp: 0,
    nonce: flow.nonce, email: 'owner@example.test', email_verified: true, ...overrides
  });
  let claims = ownerClaims();
  // getToken and verifyIdToken are overloaded with callback forms; spy on the promise forms the app uses.
  const exchange = vi.spyOn(OAuth2Client.prototype, 'getToken') as unknown as MockInstance<
    (options: GetTokenOptions) => Promise<{ tokens: { id_token: string } }>
  >;
  exchange.mockImplementation(({ code, codeVerifier }) => {
    expect(code).toBe('offline-code');
    expect(createHash('sha256').update(codeVerifier ?? '').digest('base64url')).toBe(flow.challenge);
    return Promise.resolve({ tokens: { id_token: 'offline-id-token' } });
  });
  const verify = vi.spyOn(OAuth2Client.prototype, 'verifyIdToken') as unknown as MockInstance<
    (options: { idToken: string; audience: string }) => Promise<LoginTicket>
  >;
  verify.mockImplementation((options) => {
    expect(options).toEqual({ idToken: 'offline-id-token', audience: 'offline-client-id' });
    return Promise.resolve(new LoginTicket(undefined, claims));
  });

  const badState = await request('/auth/callback?code=offline-code&state=wrong', { cookie: flow.cookie });
  expect(badState.status).toBe(403);
  expect(exchange).not.toHaveBeenCalled();
  for (const rejected of [{ email_verified: false }, { email: 'not-owner@example.test' }, { nonce: 'different-nonce' }]) {
    flow = await beginSignIn();
    claims = ownerClaims(rejected);
    const denied = await request(flow.callback, { cookie: flow.cookie });
    expect(denied.status).toBe(403);
    expect(denied.headers.getSetCookie().some((cookie) => cookie.startsWith('__Host-scout-session='))).toBe(false);
  }

  flow = await beginSignIn();
  claims = ownerClaims();
  const signedIn = await request(flow.callback, { cookie: flow.cookie });
  expect(signedIn.status).toBe(303);
  expect(signedIn.headers.get('location')).toBe('/');
  expect(signedIn.headers.get('cache-control')).toBe('no-store');
  const sessionCookie = signedIn.headers.getSetCookie().find((cookie) => cookie.startsWith('__Host-scout-session='));
  for (const attribute of [/;\s*Secure/i, /;\s*HttpOnly/i, /;\s*SameSite=Lax/i, /;\s*Max-Age=28800/i]) {
    expect(sessionCookie).toMatch(attribute);
  }
  const cookie = sessionCookie?.split(';')[0] ?? '';
  expect((await request('/', { cookie: `${cookie}x` })).status).toBe(303);

  const page = await request('/', { cookie });
  expect(page.status).toBe(200);
  expect(page.headers.get('cache-control')).toBe('no-store');
  const html = await page.text();
  for (const label of [
    'Draft Watchlist', 'Scrap Trawler', 'Artifact Workshop', 'Sleeper', 'Score: 7/10', 'Unverified',
    'Three mana is crowded.', 'Graveyard Workshop', 'Needs a sacrifice outlet.'
  ]) {
    expect(html, `missing ${label}`).toContain(label);
  }
  expect(html).not.toMatch(/Old card name|Old bear case/);

  await db.query("UPDATE evaluations SET chaff_check = 'Reloaded bear case.' WHERE deck_id = 'deck-a' AND gameplay_revision = 'latest'");
  const reloaded = await request('/', { cookie });
  expect(reloaded.status).toBe(200);
  expect(await reloaded.text()).toMatch(/Reloaded bear case\./);
});
