import { createHmac, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = '__Host-scout-session';
export const SESSION_SECONDS = 8 * 60 * 60;
export const cookieOptions = {
  path: '/',
  httpOnly: true,
  secure: true,
  sameSite: 'lax'
} as const;

export function isAllowedEmail(email: string, allowedEmail: string | undefined): boolean {
  const allowed = allowedEmail?.trim().toLowerCase();
  return Boolean(allowed && email.toLowerCase() === allowed);
}

export function sessionSecret(secret: string | undefined): string | undefined {
  return secret && Buffer.byteLength(secret) >= 32 ? secret : undefined;
}

function sign(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

export function issueOwnerSession(email: string, secret: string): string {
  const expires = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  const payload = Buffer.from(JSON.stringify({ email, expires })).toString('base64url');
  return `${payload}.${sign(payload, secret)}`;
}

export function isOwnerSession(
  token: string | undefined,
  configuredSecret: string | undefined,
  allowedEmail: string | undefined
): boolean {
  const secret = sessionSecret(configuredSecret);
  if (!token || !secret) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, signature] = parts;
  if (!payload || !signature) return false;

  const supplied = Buffer.from(signature);
  const expected = Buffer.from(sign(payload, secret));
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return false;

  try {
    const claims: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (typeof claims !== 'object' || claims === null) return false;
    const { email, expires } = claims as Record<string, unknown>;
    return (
      typeof email === 'string' &&
      typeof expires === 'number' &&
      Number.isSafeInteger(expires) &&
      expires > Math.floor(Date.now() / 1000) &&
      isAllowedEmail(email, allowedEmail)
    );
  } catch {
    return false;
  }
}
