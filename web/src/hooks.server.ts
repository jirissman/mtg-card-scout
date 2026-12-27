import type { Handle } from '@sveltejs/kit/hooks';
import { ownerAuth } from '#lib/server/owner.ts';
import { SESSION_COOKIE, isOwnerSession } from '#lib/server/session.ts';

const publicPaths = new Set(['/login', '/auth/google', '/auth/callback']);
const privateHeaders = { 'cache-control': 'no-store' };

export const handle: Handle = async ({ event, resolve }) => {
  const { pathname } = event.url;
  if (!publicPaths.has(pathname) &&
      !(await isOwnerSession(event.cookies.get(SESSION_COOKIE), ownerAuth()))) {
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
