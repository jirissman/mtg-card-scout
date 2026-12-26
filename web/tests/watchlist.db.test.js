import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { OAuth2Client } from 'google-auth-library';
import pg from 'pg';
import { startApp } from './http.js';

test('a verified owner sees the latest persisted Evaluation per deck and card after reload', async (t) => {
  assert.ok(process.env.TEST_DATABASE_URL, 'set TEST_DATABASE_URL to a disposable Postgres database');
  const schema = `watchlist_test_${randomUUID().replaceAll('-', '')}`;
  const dbUrl = new URL(process.env.TEST_DATABASE_URL);
  const db = new pg.Client({ connectionString: dbUrl.href });
  await db.connect();
  t.after(async () => {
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
  const request = await startApp(t);

  const login = await request('/login');
  assert.equal(login.status, 200);
  assert.match(await login.text(), /Sign in with Google/);

  async function beginSignIn() {
    const oauth = await request('/auth/google');
    assert.equal(oauth.status, 303);
    assert.equal(oauth.headers.get('cache-control'), 'no-store');
    const authorization = new URL(oauth.headers.get('location'));
    assert.equal(authorization.origin, 'https://accounts.google.com');
    assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(authorization.searchParams.get('redirect_uri'), new URL('/auth/callback', oauth.url).href);
    const state = authorization.searchParams.get('state');
    const nonce = authorization.searchParams.get('nonce');
    const challenge = authorization.searchParams.get('code_challenge');
    assert.ok(state && nonce && challenge);
    const cookie = oauth.headers.getSetCookie()[0].split(';')[0];
    return { callback: `/auth/callback?code=offline-code&state=${state}`, nonce, challenge, cookie };
  }

  // Stand in only for the two Google network operations, not the app's callback or session.
  let flow = await beginSignIn();
  let claims = { nonce: flow.nonce, email: 'owner@example.test', email_verified: true };
  const exchange = t.mock.method(OAuth2Client.prototype, 'getToken', async ({ code, codeVerifier }) => {
    assert.equal(code, 'offline-code');
    assert.equal(createHash('sha256').update(codeVerifier).digest('base64url'), flow.challenge);
    return { tokens: { id_token: 'offline-id-token' } };
  });
  t.mock.method(OAuth2Client.prototype, 'verifyIdToken', async (options) => {
    assert.deepEqual(options, { idToken: 'offline-id-token', audience: 'offline-client-id' });
    return { getPayload: () => claims };
  });

  const badState = await request('/auth/callback?code=offline-code&state=wrong', { cookie: flow.cookie });
  assert.equal(badState.status, 403);
  assert.equal(exchange.mock.callCount(), 0);
  for (const rejected of [{ email_verified: false }, { email: 'not-owner@example.test' }, { nonce: 'different-nonce' }]) {
    flow = await beginSignIn();
    claims = { nonce: flow.nonce, email: 'owner@example.test', email_verified: true, ...rejected };
    const denied = await request(flow.callback, { cookie: flow.cookie });
    assert.equal(denied.status, 403);
    assert.ok(!denied.headers.getSetCookie().some((cookie) => cookie.startsWith('__Host-scout-session=')));
  }

  flow = await beginSignIn();
  claims = { nonce: flow.nonce, email: 'owner@example.test', email_verified: true };
  const signedIn = await request(flow.callback, { cookie: flow.cookie });
  assert.equal(signedIn.status, 303);
  assert.equal(signedIn.headers.get('location'), '/');
  assert.equal(signedIn.headers.get('cache-control'), 'no-store');
  const sessionCookie = signedIn.headers.getSetCookie().find((cookie) => cookie.startsWith('__Host-scout-session='));
  for (const attribute of [/;\s*Secure/i, /;\s*HttpOnly/i, /;\s*SameSite=Lax/i, /;\s*Max-Age=28800/i]) {
    assert.match(sessionCookie, attribute);
  }
  const cookie = sessionCookie.split(';')[0];
  assert.equal((await request('/', { cookie: `${cookie}x` })).status, 303);

  const page = await request('/', { cookie });
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  const html = await page.text();
  for (const label of [
    'Draft Watchlist', 'Scrap Trawler', 'Artifact Workshop', 'Sleeper', 'Score: 7/10', 'Unverified',
    'Three mana is crowded.', 'Graveyard Workshop', 'Needs a sacrifice outlet.'
  ]) {
    assert.ok(html.includes(label), `missing ${label}`);
  }
  assert.doesNotMatch(html, /Old card name|Old bear case/);

  await db.query("UPDATE evaluations SET chaff_check = 'Reloaded bear case.' WHERE deck_id = 'deck-a' AND gameplay_revision = 'latest'");
  const reloaded = await request('/', { cookie });
  assert.equal(reloaded.status, 200);
  assert.match(await reloaded.text(), /Reloaded bear case\./);
});
