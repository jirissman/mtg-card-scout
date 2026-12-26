import { ALLOWED_EMAIL, SESSION_SECRET } from '$app/env/private';
import { createOwnerAuth, type OwnerAuth } from './session.ts';

/** The configured owner sign-in, or undefined when sign-in is not configured. */
export function ownerAuth(): OwnerAuth | undefined {
  return ALLOWED_EMAIL && SESSION_SECRET ? createOwnerAuth(ALLOWED_EMAIL, SESSION_SECRET) : undefined;
}
