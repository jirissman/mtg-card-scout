import { randomBytes } from 'node:crypto';
import { error } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { OAuth2Client } from 'google-auth-library';
import { sessionSecret } from './session';

export const FLOW_COOKIE = '__Host-scout-oauth';
export const FLOW_SECONDS = 10 * 60;

export function randomToken(): string {
  return randomBytes(32).toString('base64url');
}

export function googleClient(url: URL) {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret, ALLOWED_EMAIL } = env;
  const secret = sessionSecret(env.SESSION_SECRET);
  if (!clientId || !clientSecret || !ALLOWED_EMAIL?.trim() || !secret) {
    error(503, 'Google sign-in is not configured.');
  }

  // Register this exact, deployment-specific URI in the Google OAuth Web client.
  const redirectUri = new URL('/auth/callback', url.origin).href;
  return { client: new OAuth2Client(clientId, clientSecret, redirectUri), clientId, secret };
}
