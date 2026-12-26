import { defineEnvVars } from '@sveltejs/kit/env';

const optional = (input: string | undefined) => input;

// Optional so the app builds without secrets; routes answer 503 or deny access when one is missing.
export const variables = defineEnvVars({
  DATABASE_URL: { description: 'Postgres TCP URL for the Scout database', schema: optional },
  GOOGLE_CLIENT_ID: { description: 'Google OAuth Web application client ID', schema: optional },
  GOOGLE_CLIENT_SECRET: { description: 'Google OAuth Web application client secret', schema: optional },
  ALLOWED_EMAIL: { description: 'The one verified Google email allowed to sign in', schema: optional },
  SESSION_SECRET: { description: 'HMAC secret for session cookies, at least 32 bytes', schema: optional }
});
