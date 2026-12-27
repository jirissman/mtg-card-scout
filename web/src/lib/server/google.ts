import { randomBytes } from 'node:crypto';
import { error, type Cookies } from '@sveltejs/kit';
import { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } from '$app/env/private';
import { OAuth2Client } from 'google-auth-library';
import { z } from 'zod';
import { parseJson } from './json.ts';
import { ownerAuth } from './owner.ts';
import { cookieOptions } from './session.ts';

const FLOW_COOKIE = '__Host-scout-oauth';
const FLOW_SECONDS = 10 * 60;

const OAuthFlow = z.object({ state: z.string(), nonce: z.string(), codeVerifier: z.string() });
type OAuthFlow = z.infer<typeof OAuthFlow>;

export function writeFlow(cookies: Cookies, flow: OAuthFlow): void {
  cookies.set(FLOW_COOKIE, JSON.stringify(flow), { ...cookieOptions, maxAge: FLOW_SECONDS });
}

/** Reads the sign-in flow once; the cookie is always cleared so a flow cannot be replayed. */
export function takeFlow(cookies: Cookies): OAuthFlow | undefined {
  const cookie = cookies.get(FLOW_COOKIE);
  cookies.delete(FLOW_COOKIE, cookieOptions);
  return cookie === undefined ? undefined : parseJson(OAuthFlow, cookie);
}

export function randomToken(): string {
  return randomBytes(32).toString('base64url');
}

export function googleClient(url: URL) {
  const clientId = GOOGLE_CLIENT_ID;
  const clientSecret = GOOGLE_CLIENT_SECRET;
  const auth = ownerAuth();
  if (!clientId || !clientSecret || !auth) {
    error(503, 'Google sign-in is not configured.');
  }

  // Register this exact, deployment-specific URI in the Google OAuth Web client.
  const redirectUri = new URL('/auth/callback', url.origin).href;
  return { client: new OAuth2Client(clientId, clientSecret, redirectUri), clientId, auth };
}
