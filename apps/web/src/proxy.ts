import { NextResponse, type NextRequest } from 'next/server';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { LIVE_END } from '@/lib/live';

const KEY = process.env.MEDIA_API_KEY;
const COOKIE = 'feed_owner';
// Derived from the key, so rotating MEDIA_API_KEY also signs out every browser.
const SESSION = KEY ? createHmac('sha256', KEY).update('owner-session').digest('hex') : '';

/**
 * Owner-only gate for the Studio and the media/share API routes. The secret is MEDIA_API_KEY:
 * - `Authorization: Bearer <key>` for scripts and the iOS Shortcut
 * - Basic auth with the key as password (any username) for the browser. A successful
 *   login sets an HttpOnly cookie so the Studio's own fetches to /api pass too.
 */
export function proxy(request: NextRequest) {
  // Until the trip ends the front page is the live page (checked per request: the pages are static)
  if (request.nextUrl.pathname === '/') {
    return new Date() < LIVE_END
      ? NextResponse.redirect(new URL('/live', request.url), 307)
      : NextResponse.next();
  }

  if (!KEY) {
    // Local dev may run the media server without a key; never fail open in production.
    return process.env.NODE_ENV === 'development'
      ? NextResponse.next()
      : new NextResponse('MEDIA_API_KEY not configured', { status: 500 });
  }

  if (safeEqual(request.cookies.get(COOKIE)?.value, SESSION)) return NextResponse.next();

  const [scheme, value = ''] = (request.headers.get('authorization') ?? '').split(' ');
  if (scheme === 'Bearer' && safeEqual(value, KEY)) return NextResponse.next();

  if (scheme === 'Basic') {
    const password = Buffer.from(value, 'base64').toString().split(':').slice(1).join(':');
    if (safeEqual(password, KEY)) {
      const response = NextResponse.next();
      response.cookies.set(COOKIE, SESSION, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/',
        maxAge: 60 * 60 * 24 * 30,
      });
      return response;
    }
  }

  return new NextResponse('Unauthorized', {
    status: 401,
    headers: { 'WWW-Authenticate': 'Basic realm="feed", charset="UTF-8"' },
  });
}

function safeEqual(input: string | undefined, expected: string): boolean {
  if (!input || !expected) return false;
  const a = Buffer.from(input);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const config = {
  matcher: ['/', '/studio/:path*', '/api/upload', '/api/media/:path*', '/api/share'],
};
