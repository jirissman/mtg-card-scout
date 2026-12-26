import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';

const SessionClaims = z.object({ email: z.string() });

export const SESSION_COOKIE = '__Host-scout-session';
export const SESSION_SECONDS = 8 * 60 * 60;
export const cookieOptions = {
  path: '/',
  httpOnly: true,
  secure: true,
  sameSite: 'lax'
} as const;

/** Who may sign in and the key that signs their session. */
export interface OwnerAuth {
  allowedEmail: string;
  key: Uint8Array;
}

export function createOwnerAuth(allowedEmail: string, secret: string): OwnerAuth {
  return { allowedEmail: allowedEmail.toLowerCase(), key: new TextEncoder().encode(secret) };
}

export function isAllowedEmail(email: string, auth: OwnerAuth): boolean {
  return email.toLowerCase() === auth.allowedEmail;
}

export function issueOwnerSession(email: string, auth: OwnerAuth): Promise<string> {
  return new SignJWT({ email })
    .setProtectedHeader({ alg: 'HS256' })
    .setExpirationTime(Math.floor(Date.now() / 1000) + SESSION_SECONDS)
    .sign(auth.key);
}

export async function isOwnerSession(token: string | undefined, auth: OwnerAuth | undefined): Promise<boolean> {
  if (!token || !auth) return false;
  try {
    const { payload } = await jwtVerify(token, auth.key, { algorithms: ['HS256'], requiredClaims: ['exp'] });
    const claims = SessionClaims.safeParse(payload);
    return claims.success && isAllowedEmail(claims.data.email, auth);
  } catch {
    return false;
  }
}
