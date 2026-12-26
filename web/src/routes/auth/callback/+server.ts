import { error, redirect } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import type { TokenPayload } from 'google-auth-library';
import { FLOW_COOKIE, googleClient } from '$lib/server/google';
import {
  cookieOptions, isAllowedEmail, issueOwnerSession, SESSION_COOKIE, SESSION_SECONDS
} from '$lib/server/session';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ cookies, url }) => {
  const flowCookie = cookies.get(FLOW_COOKIE);
  cookies.delete(FLOW_COOKIE, cookieOptions);
  const code = url.searchParams.get('code');
  const returnedState = url.searchParams.get('state');
  if (!flowCookie || !code || !returnedState || url.searchParams.has('error')) {
    error(403, 'Sign-in could not be completed.');
  }

  let flow: { state: string; nonce: string; codeVerifier: string };
  try {
    flow = JSON.parse(flowCookie);
  } catch {
    error(403, 'Sign-in could not be completed.');
  }
  if (!flow || flow.state !== returnedState || typeof flow.nonce !== 'string' ||
      typeof flow.codeVerifier !== 'string') {
    error(403, 'Sign-in could not be completed.');
  }

  const { client, clientId, secret } = googleClient(url);
  let claims: TokenPayload | undefined;
  try {
    const { tokens } = await client.getToken({ code, codeVerifier: flow.codeVerifier });
    if (tokens.id_token) {
      const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: clientId });
      claims = ticket.getPayload();
    }
  } catch {
    // Do not emit Google errors containing codes, token data, or client configuration.
    error(403, 'Sign-in could not be completed.');
  }

  if (typeof claims?.email !== 'string' || claims.email_verified !== true || claims.nonce !== flow.nonce ||
      !isAllowedEmail(claims.email, env.ALLOWED_EMAIL)) {
    error(403, 'Sign-in could not be completed.');
  }

  cookies.set(SESSION_COOKIE, issueOwnerSession(claims.email, secret), {
    ...cookieOptions,
    maxAge: SESSION_SECONDS
  });
  redirect(303, '/');
};
