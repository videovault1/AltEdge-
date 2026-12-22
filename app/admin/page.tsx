import { accessOf, adminEmails, requireAdmin, trialLabel, type Profile } from '@/lib/auth';
import { getState } from '@/lib/db';
import { supabaseAdmin } from '@/lib/supabase/server';
import { addAllowlist, referralsPaidOut, removeAllowlist, runGenerate, runGrade, runStripeSetup, setAccess } from './actions';
import { getReferrersForAdmin } from '@/lib/referrals';
import { stripeMode } from '@/lib/stripe';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

interface RunState {
  at?: string;
  mode?: string;
  events?: number;
  analysed?: number;
  legs?: number;
  tickets?: number;
  kept?: boolean;
  creditsUsed?: number;
  graded?: number;
  voided?: number;
  errors?: string[];
  quota?: { remaining?: string; used?: string };
  sports?: string[];
  weather?: string[];
  cards?: string[];
}

function when(iso?: string | null) {
  return iso ? new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'short', timeStyle: 'short' }) : 'never';
}

function AccessButton({ id, access, label, primary }: { id: string; access: string; label: string; primary?: boolean }) {
  return (
    <form action={setAccess}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="access" value={access} />
      <button className={`btn small ${primary ? 'primary' : ''}`}>{label}</button>
    </form>
  );
}

export default async function AdminPage() {
  await requireAdmin();
  const sb = supabaseAdmin();
  const [{ data }, { data: allow }] = await Promise.all([
    sb.from('profiles').select('*').order('created_at', { ascending: false }).limit(500),
    sb.from('allowlist').select('*').order('added_at', { ascending: false }),
  ]);
  const admins = adminEmails();
  const members = ((data ?? []) as Profile[]).map((p) => ({ p, ...accessOf(p, admins.includes(p.email)) }));
  const count = (k: string) => members.filter((m) => m.kind === k).length;
  const monthly = members.filter((m) => m.kind === 'subscribed' && m.p.sub_plan === 'monthly').length;
  const yearly = members.filter((m) => m.kind === 'subscribed' && m.p.sub_plan === 'yearly').length;
  const halfyear = members.filter((m) => m.kind === 'subscribed' && m.p.sub_plan === 'halfyear').length;
  const stripeKeySet = !!process.env.STRIPE_SECRET_KEY;
  const mode = stripeMode();
  const [nba, nfl, nhl, mix, mma, challenge, ladderNba, longshot, grade, stripeSetup] = await Promise.all([
    getState<RunState>('last_generate_nba'),
    getState<RunState>('last_generate_nfl'),
    getState<RunState>('last_generate_nhl'),
    getState<RunState>('last_generate_mix'),
    getState<RunState>('last_generate_mma'),
    getState<RunState & { odds?: number; prob?: number; pool?: number }>('last_generate_challenge'),
    getState<RunState & { odds?: number; prob?: number; pool?: number }>('last_generate_ladder_nba'),
    getState<RunState & { odds?: number; prob?: number; pool?: number }>('last_generate_longshot'),
    getState<RunState>('last_grade'),
    getState<{ at?: string; mode?: string; prices?: Record<string, string>; webhook?: string; errors?: string[] }>(`stripe_setup_${mode}`),
  ]);

  const referrers = await getReferrersForAdmin().catch(() => []);

  return (
    <div className="stack">
      <h2>Members</h2>
      <div className="rec-grid">
        <div className="rec">
          <div className="rec-label">Paying</div>
          <div className="rec-wl">{count('subscribed')}</div>
          <div className="rec-sub">
            {monthly} monthly · {halfyear} 6-month · {yearly} yearly · ~${(monthly * 9.99 + (halfyear * 49.99) / 6 + (yearly * 79.99) / 12).toFixed(0)}/mo
          </div>
        </div>
        <div className="rec">
          <div className="rec-label">Trials / free / expired</div>
          <div className="rec-wl">
            {count('trial')} / {count('comped')} / {count('expired')}
          </div>
          <div className="rec-sub">{count('banned')} banned</div>
        </div>
      </div>

      <div className="card stack tight">
        <strong>Give free access</strong>
        <p className="muted small">Approved emails skip the trial and paywall, now or whenever they sign up.</p>
        <form action={addAllowlist} className="row">
          <input name="email" type="email" placeholder="friend@email.com" required />
          <button className="btn small primary">Approve</button>
        </form>
        {((allow ?? []) as { email: string }[]).map((a) => (
          <div key={a.email} className="row between small">
            <span>{a.email}</span>
            <form action={removeAllowlist}>
              <input type="hidden" name="email" value={a.email} />
              <button className="link small">Remove</button>
            </form>
          </div>
        ))}
      </div>

      {referrers.map(({ userId, handle, summary: r }) => (
        <div key={userId} className="card stack tight">
          <strong>Referrals · @{handle}</strong>
          <span className="small">
            Owed <strong>${(r.owedCents / 100).toFixed(2)}</strong> · {r.paid} paid · {r.started} started · {r.clicks} link opens
            {r.paidOutCents ? ` · $${(r.paidOutCents / 100).toFixed(2)} paid out` : ''}
          </span>
          {r.rows.slice(0, 20).map((x, i) => (
            <div key={`${x.handle}-${i}`} className="row between small">
              <span>
                @{x.handle} <span className="muted">· {when(x.joined)}{x.channel ? ` · via ${x.channel}` : ''}</span>
              </span>
              <span className="muted">{x.status === 'paid' ? (x.paidOutAt ? 'paid · paid out' : `paid · $${(x.amountCents / 100).toFixed(2)} owed`) : x.status}</span>
            </div>
          ))}
          {r.owedCents > 0 && (
            <form action={referralsPaidOut}>
              <input type="hidden" name="id" value={userId} />
              <button className="btn small primary">Mark ${(r.owedCents / 100).toFixed(2)} paid out</button>
            </form>
          )}
        </div>
      ))}

      {members.map(({ p, kind, trialMsLeft }) => (
        <div key={p.id} className="user-row">
          <div className="grow">
            <div>
              @{p.handle} <span className="muted small">{p.email}</span>
            </div>
            <div className="muted small">
              {kind === 'trial'
                ? `trial · ${trialLabel(trialMsLeft)}`
                : kind === 'subscribed'
                  ? `${p.sub_plan ?? 'paid'} · ${p.sub_status}${p.sub_cancel_at_period_end ? ' · canceling' : ''} · renews ${when(p.sub_period_end)}`
                  : kind}{' '}
              · joined {when(p.created_at)}
            </div>
          </div>
          {kind !== 'admin' &&
            (p.access === 'banned' ? (
              <AccessButton id={p.id} access="standard" label="Unban" />
            ) : (
              <>
                {p.access === 'comped' ? (
                  <AccessButton id={p.id} access="standard" label="Remove free" />
                ) : (
                  <AccessButton id={p.id} access="comped" label="Give free" primary />
                )}
                <AccessButton id={p.id} access="banned" label="Ban" />
              </>
            ))}
        </div>
      ))}

      <h2>Engine</h2>
      {(
        [
          ['nba', nba],
          ['nfl', nfl],
          ['nhl', nhl],
          ['mix', mix],
          ['mma', mma],
        ] as const
      ).map(([sport, s]) => (
        <div className="card stack tight" key={sport}>
          <div className="row between">
            <strong>{sport === 'mix' ? 'Mixed-sport picks' : sport === 'mma' ? 'UFC/MMA lines (Build only)' : `${sport.toUpperCase()} picks`}</strong>
            <form action={runGenerate}>
              <input type="hidden" name="sport" value={sport} />
              <button className="btn small">Run now</button>
            </form>
          </div>
          <div className="muted small">
            Last run {when(s?.at)}
            {s?.mode && ` · odds: ${s.mode}`}
            {s?.events !== undefined &&
              (sport === 'mix'
                ? ` · ${s.events} games across ${(s.sports ?? []).map((x) => x.toUpperCase()).join(' + ') || 'no sports'} · ${s.tickets} tickets`
                : sport === 'mma'
                  ? ` · ${s.analysed}/${s.events} fights · ${s.legs} lines${s.cards?.length ? ` · ${s.cards.join(', ')}` : ''}`
                  : ` · ${s.analysed}/${s.events} games · ${s.legs} lines · ${s.tickets} tickets`)}
            {s?.creditsUsed !== undefined && ` · ${s.creditsUsed} credits used`}
            {s?.kept && ' · kept existing tickets (games started)'}
            {s?.quota?.remaining && ` · credits left: ${s.quota.remaining}`}
          </div>
          {s?.weather?.length ? <p className="muted small">Stadium weather: {s.weather.join(' · ')}</p> : null}
          {s?.errors?.length ? <pre className="errors">{s.errors.slice(0, 6).join('\n')}</pre> : null}
        </div>
      ))}
      {(
        [
          ['Daily Challenge', 'challenge', challenge, '12:40 PM ET'],
          ['NBA Unders Ladder', 'ladder_nba', ladderNba, '12:45 PM ET'],
          ['Plus Money Play', 'longshot', longshot, '12:50 PM ET'],
        ] as const
      ).map(([label, key, st, posts]) => (
        <div key={key} className="card stack tight">
          <div className="row between">
            <strong>{label}</strong>
            <form action={runGenerate}>
              <input type="hidden" name="sport" value={key} />
              <button className="btn small">Run now</button>
            </form>
          </div>
          <div className="muted small">
            Last run {when(st?.at)}
            {st?.legs ? ` · ${st.legs} leg${st.legs === 1 ? '' : 's'} at ${st.odds! > 0 ? '+' : ''}${st.odds} (${Math.round((st.prob ?? 0) * 100)}%)` : ''}
            {st?.pool !== undefined && ` · from ${st.pool} lines`}
            {st?.kept && ' · kept (game started)'}
            {` · posts ${posts}, after the sport runs`}
          </div>
          {st?.errors?.length ? <pre className="errors">{st.errors.slice(0, 4).join('\n')}</pre> : null}
        </div>
      ))}
      <div className="card stack tight">
        <div className="row between">
          <strong>Grading</strong>
          <form action={runGrade}>
            <button className="btn small">Grade now</button>
          </form>
        </div>
        <div className="muted small">
          Last run {when(grade?.at)}
          {grade?.graded !== undefined && ` · ${grade.graded} legs graded · ${grade.voided} void · ${grade.tickets} tickets settled`}
        </div>
        {grade?.errors?.length ? <pre className="errors">{grade.errors.slice(0, 6).join('\n')}</pre> : null}
      </div>
      <h2>Payments</h2>
      <div className="card stack tight">
        <div className="row between">
          <strong>Stripe {stripeKeySet ? (mode === 'live' ? '· LIVE' : '· sandbox (test)') : ''}</strong>
          {stripeKeySet && (
            <form action={runStripeSetup}>
              <button className="btn small">{stripeSetup?.prices ? 'Re-check' : 'Set up Stripe'}</button>
            </form>
          )}
        </div>
        <div className="muted small">
          {!stripeKeySet
            ? 'Add STRIPE_SECRET_KEY in Vercel, then tap Set up Stripe here.'
            : stripeSetup?.prices
              ? `Ready ${when(stripeSetup.at)} · $9.99/month, $49.99/6 months and $79.99/year plans · webhook ${stripeSetup.webhook} · customer portal on`
              : 'Not set up yet. One tap creates the two plans, the webhook and the cancel/update-card portal.'}
        </div>
        {stripeSetup?.errors?.length ? <pre className="errors">{stripeSetup.errors.join('\n')}</pre> : null}
      </div>
      <p className="muted small">
        Running picks takes 1–3 minutes. Mixed-sport picks are built from the latest NBA, NFL and NHL runs, so run those first. UFC/MMA only refreshes the lines members build with: it never makes premade tickets and never goes into Mix. Re-running before the first game replaces today&apos;s tickets; after a game starts they stay locked. Moderation:
        as admin you can delete any post or comment from the feed.
      </p>
    </div>
  );
}
