import type { Handle } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { SESSION_COOKIE, isOwnerSession } from '$lib/server/session';

const publicPaths = new Set(['/login', '/auth/google', '/auth/callback']);
const privateHeaders = { 'cache-control': 'no-store' };

export const handle: Handle = ({ event, resolve }) => {
  const { pathname } = event.url;
  if (!publicPaths.has(pathname) &&
      !isOwnerSession(event.cookies.get(SESSION_COOKIE), env.SESSION_SECRET, env.ALLOWED_EMAIL)) {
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
