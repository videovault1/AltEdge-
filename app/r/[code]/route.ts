import { NextResponse } from 'next/server';
import { checkReferralCode, REF_COOKIE } from '@/lib/referrals';

export const dynamic = 'force-dynamic';

/** A referral link: altedgepicks.com/r/<code>. Remembers the code for 30 days and opens sign-up. */
export async function GET(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code: raw } = await params;
  const code = decodeURIComponent(raw).trim().toLowerCase();
  const url = new URL('/login', req.url);
  if (!(await checkReferralCode(code))) return NextResponse.redirect(url);
  url.searchParams.set('ref', code);
  const res = NextResponse.redirect(url);
  // Readable by the sign-up form, which sends it with the new account.
  res.cookies.set(REF_COOKIE, code, { path: '/', maxAge: 30 * 86400, sameSite: 'lax', secure: true, httpOnly: false });
  return res;
}
