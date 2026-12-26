import type { Handle } from '@sveltejs/kit/hooks';
import { ALLOWED_EMAIL, SESSION_SECRET } from '$app/env/private';
import { SESSION_COOKIE, isOwnerSession } from '#lib/server/session.ts';

const publicPaths = new Set(['/login', '/auth/google', '/auth/callback']);
const privateHeaders = { 'cache-control': 'no-store' };

export const handle: Handle = ({ event, resolve }) => {
  const { pathname } = event.url;
  if (!publicPaths.has(pathname) &&
      !isOwnerSession(event.cookies.get(SESSION_COOKIE), SESSION_SECRET, ALLOWED_EMAIL)) {
    if (event.isDataRequest || pathname === '/api' || pathname.startsWith('/api/')) {
      return new Response(null, { status: 401, headers: privateHeaders });
    }
    return new Response(null, {
      status: 303,
      headers: { ...privateHeaders, location: '/login' }
    });
  }

  event.setHeaders(privateHeaders);
  return resolve(event);
};
