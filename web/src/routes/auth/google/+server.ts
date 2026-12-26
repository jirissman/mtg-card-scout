import { redirect } from '@sveltejs/kit';
import { CodeChallengeMethod } from 'google-auth-library';
import { googleClient, randomToken, writeFlow } from '#lib/server/google.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ cookies, url }) => {
  const { client } = googleClient(url);
  const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
  const state = randomToken();
  const nonce = randomToken();
  writeFlow(cookies, { state, nonce, codeVerifier });

  const authorizationUrl = client.generateAuthUrl({
    scope: ['openid', 'email'],
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: CodeChallengeMethod.S256
  });
  redirect(303, authorizationUrl, { external: ['https://accounts.google.com'] });
};
