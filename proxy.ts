// Next.js 16 proxy (formerly middleware): refreshes the Supabase session and gates pages behind sign-in.
import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

const PUBLIC = ['/login', '/auth', '/terms', '/results', '/r/', '/sw.js', '/api/push/key'];

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  // Checks the session token locally against the project's public keys (and refreshes it when it has expired),
  // instead of a round trip to the auth server on every request.
  let user: unknown = null;
  try {
    const { data } = await supabase.auth.getClaims();
    user = data?.claims?.sub ? data.claims : null;
  } catch {
    /* fall through */
  }
  // No verified token: ask the auth server (instant when there's no session at all).
  if (!user) user = (await supabase.auth.getUser()).data.user;
  const path = request.nextUrl.pathname;
  // API routes answer 401 themselves; cron routes use CRON_SECRET.
  if (!user && !path.startsWith('/api') && !PUBLIC.some((p) => path.startsWith(p))) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    return NextResponse.redirect(url);
  }
  return response;
}

export const config = {
  // Skip static assets: brand images, icons, share image and manifest must load before sign-in.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icon|apple-icon|opengraph-image|manifest.webmanifest|brand/).*)'],
};
