import { defineEnvVars } from '@sveltejs/kit/env';
import { z } from 'zod';

const optional = z.string().optional();

// Optional so the app builds without secrets; routes answer 503 or deny access when one is missing.
export const variables = defineEnvVars({
  DATABASE_URL: { description: 'Postgres TCP URL for the Scout database', schema: optional },
  GOOGLE_CLIENT_ID: { description: 'Google OAuth Web application client ID', schema: optional },
  GOOGLE_CLIENT_SECRET: { description: 'Google OAuth Web application client secret', schema: optional },
  ALLOWED_EMAIL: {
    description: 'The one verified Google email allowed to sign in',
    schema: z.string().trim().toLowerCase().pipe(z.email()).optional()
  },
  SESSION_SECRET: {
    description: 'Secret that signs session cookies, at least 32 characters',
    schema: z.string().min(32).optional()
  }
});
