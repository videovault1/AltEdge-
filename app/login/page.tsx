'use client';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { supabaseBrowser } from '@/lib/supabase/browser';
import { PLANS, SUPPORT_EMAIL, TERMS_VERSION, TRIAL_HOURS } from '@/lib/config';

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<'in' | 'up'>('up');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [handle, setHandle] = useState('');
  const [age, setAge] = useState(false);
  const [terms, setTerms] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Referral link code (altedgepicks.com/r/<code>): from the link or the cookie it set, sent with the new account.
  const [ref, setRef] = useState<string | null>(null);
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('ref');
    const fromCookie = document.cookie.match(/(?:^|; )altedge_ref=([^;]+)/)?.[1];
    const code = (fromUrl ?? (fromCookie ? decodeURIComponent(fromCookie) : '')).trim().toLowerCase();
    if (/^[a-z0-9]{6,20}$/.test(code)) setRef(code);
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (mode === 'up' && (!age || !terms)) {
      setMsg('Please confirm you are 21+ and agree to the Terms & Disclaimer.');
      return;
    }
    if (mode === 'up' && !/^[a-z0-9_]{3,20}$/.test(handle)) {
      setMsg('Username: 3-20 letters, numbers or underscores.');
      return;
    }
    setBusy(true);
    const sb = supabaseBrowser();
    if (mode === 'up') {
      const { data, error } = await sb.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback`,
          data: { handle, display_name: handle, terms_version: TERMS_VERSION, age_confirmed: 'true', ...(ref ? { ref } : {}) },
        },
      });
      if (error) setMsg(error.message);
      else if (data.session) {
        router.push('/picks');
        router.refresh();
      } else if (data.user && (data.user.identities?.length ?? 0) === 0) {
        // This email already has an account: sign straight in if the password matches, else send them to Sign in.
        const signIn = await sb.auth.signInWithPassword({ email, password });
        if (!signIn.error) {
          router.push('/picks');
          router.refresh();
        } else {
          setMode('in');
          setMsg('You already have an account with this email. Sign in below.');
        }
      } else setMsg('Check your email to confirm your address, then sign in to start your free trial.');
    } else {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) setMsg(/invalid login/i.test(error.message) ? 'Wrong email or password.' : error.message);
      else {
        router.push('/picks');
        router.refresh();
      }
    }
    setBusy(false);
  }

  return (
    <div className="auth">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/logo.webp" alt="AltEdge" className="hero-logo" />
      <h1>{mode === 'in' ? 'Sign in' : `Start your ${TRIAL_HOURS}-hour free trial`}</h1>
      {ref && mode === 'up' && <p className="tracked small">You were invited by a member. Your free trial starts when you sign up.</p>}
      <p className="muted">
        {mode === 'in' ? 'Welcome back.' : 'No card needed. Daily NBA, NFL and NHL picks in 4 risk tiers, mixed-sport parlays, a pick builder, streak board and AI assistant.'}
      </p>
      <form onSubmit={submit} className="stack">
        <input type="email" required placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
        {mode === 'up' && (
          <input
            required
            placeholder="Username (shown on your profile)"
            value={handle}
            maxLength={20}
            onChange={(e) => setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
            autoComplete="username"
          />
        )}
        <input
          type="password"
          required
          minLength={8}
          placeholder="Password (8+ characters)"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
        />
        {mode === 'up' && (
          <>
            <label className="toggle">
              <input type="checkbox" checked={age} onChange={(e) => setAge(e.target.checked)} /> I am 21 or older (or the legal betting age where I live, if
              higher).
            </label>
            <label className="toggle">
              <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} /> I agree to the{' '}
              <Link href="/terms" target="_blank">
                Terms of Use &amp; Disclaimer
              </Link>
              . Picks are opinions, not guarantees, and I am responsible for my own bets.
            </label>
          </>
        )}
        <button className="btn primary" disabled={busy}>
          {busy ? '…' : mode === 'in' ? 'Sign in' : 'Create account'}
        </button>
      </form>
      {msg && <p className="notice">{msg}</p>}
      <button type="button" className="link" onClick={() => setMode(mode === 'in' ? 'up' : 'in')}>
        {mode === 'in' ? 'New here? Start a free trial' : 'Have an account? Sign in'}
      </button>
      <Link href="/results" className="small">
        See our public record first
      </Link>
      <section className="card stack tight small">
        <strong>Plans</strong>
        <div>
          After the free trial: {PLANS.monthly.price}/{PLANS.monthly.per}, {PLANS.halfyear.price} for 6 months or {PLANS.yearly.price}/{PLANS.yearly.per} (the 6-month and yearly plans include unlimited custom builds). Renews automatically until you
          cancel. Cancel any time in Settings and keep access to the end of the period you paid for. Payments are non-refundable except where the law
          requires.
        </div>
        <div className="muted">
          AltEdge sells research and picks only. It is not a sportsbook, takes no bets and offers no prizes. Support: {SUPPORT_EMAIL} ·{' '}
          <Link href="/terms">Terms</Link>
        </div>
      </section>
    </div>
  );
}
