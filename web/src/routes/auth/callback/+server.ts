import { error, redirect } from '@sveltejs/kit';
import type { TokenPayload } from 'google-auth-library';
import { googleClient, takeFlow } from '#lib/server/google.ts';
import {
  cookieOptions, isAllowedEmail, issueOwnerSession, SESSION_COOKIE, SESSION_SECONDS
} from '#lib/server/session.ts';
import type { RequestHandler } from './$types';

// One message for every failure, so responses do not reveal which check failed.
function deny(): never {
  error(403, 'Sign-in could not be completed.');
}

export const GET: RequestHandler = async ({ cookies, url }) => {
  const flow = takeFlow(cookies);
  const code = url.searchParams.get('code');
  if (!flow || !code || url.searchParams.has('error') || url.searchParams.get('state') !== flow.state) {
    deny();
  }

  const { client, clientId, auth } = googleClient(url);
  let claims: TokenPayload | undefined;
  try {
    const { tokens } = await client.getToken({ code, codeVerifier: flow.codeVerifier });
    if (tokens.id_token) {
      const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: clientId });
      claims = ticket.getPayload();
    }
  } catch {
    // Do not emit Google errors containing codes, token data, or client configuration.
    deny();
  }

  if (typeof claims?.email !== 'string' || claims.email_verified !== true || claims.nonce !== flow.nonce ||
      !isAllowedEmail(claims.email, auth)) {
    deny();
  }

  cookies.set(SESSION_COOKIE, await issueOwnerSession(claims.email, auth), {
    ...cookieOptions,
    maxAge: SESSION_SECONDS
  });
  redirect(303, '/');
};
