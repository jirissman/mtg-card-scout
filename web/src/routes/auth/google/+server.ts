import { redirect } from '@sveltejs/kit';
import { CodeChallengeMethod } from 'google-auth-library';
import { FLOW_COOKIE, FLOW_SECONDS, googleClient, randomToken } from '#lib/server/google.ts';
import { cookieOptions } from '#lib/server/session.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ cookies, url }) => {
  const { client } = googleClient(url);
  const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
  const state = randomToken();
  const nonce = randomToken();
  cookies.set(FLOW_COOKIE, JSON.stringify({ state, nonce, codeVerifier }), {
    ...cookieOptions,
    maxAge: FLOW_SECONDS
  });

  const authorizationUrl = client.generateAuthUrl({
    scope: ['openid', 'email'],
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: CodeChallengeMethod.S256
  });
  redirect(303, authorizationUrl, { external: ['https://accounts.google.com'] });
};
