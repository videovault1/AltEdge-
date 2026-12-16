'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LINE_CHOICES } from '@/lib/data/markets';
import { TIERS, tierForLegs, type CustomRequest, type SortMode, type StreakSort } from '@/lib/engine/tiers';
import { americanToDecimal, decimalToAmerican } from '@/lib/engine/math';
import { SIDELESS, sideText, STAT_LABELS } from '@/lib/engine/types';
import { fmtOdds, fmtPct, type LegView, type TicketView } from '@/lib/view';
import { Leg, LegHead, TicketCard } from './TicketCard';

type Sport = 'nba' | 'nfl' | 'nhl' | 'mix' | 'mma';
const SPORT_TABS: [Sport, string][] = [
  ['nba', 'NBA'],
  ['nfl', 'NFL'],
  ['nhl', 'NHL'],
  ['mix', 'Mix'],
  ['mma', 'UFC'],
];
const DEFAULT_LADDER_STAT: Record<Sport, string> = { nba: 'points', nfl: 'pass_yds', nhl: 'shots_on_goal', mix: 'points', mma: 'fight_win' };
const LADDER_HINT: Record<Sport, string> = {
  nba: 'Player or team, e.g. Jalen Brunson',
  nfl: 'Player or team, e.g. Josh Allen',
  nhl: 'Player or team, e.g. Connor McDavid',
  mix: 'Player or team',
  mma: 'Fighter, e.g. Charles Oliveira',
};
type Tab = 'build' | 'streaks' | 'ladder' | 'slip';

interface StreakRow {
  key: string;
  subject: string;
  statKey: string;
  side: string;
  streak: number;
  matchup: string;
  best: LegView;
  safest: LegView;
  main: LegView | null;
}

const ODDS: Record<string, { label: string; range: Partial<CustomRequest> }> = {
  any: { label: 'Any', range: {} },
  chalk: { label: 'Chalk', range: { maxPrice: -150 } },
  even: { label: 'Near even', range: { minPrice: -160, maxPrice: 160 } },
  plus: { label: 'Plus money', range: { minPrice: 100 } },
};

const BOARD_SORTS: { key: StreakSort; label: string }[] = [
  { key: 'streak', label: 'Longest' },
  { key: 'payout', label: 'Payout' },
  { key: 'safest', label: 'Safest' },
  { key: 'value', label: 'Value' },
];

const SORTS: { key: SortMode; label: string }[] = [
  { key: 'probability', label: 'Most likely' },
  { key: 'edge', label: 'Best value' },
  { key: 'payout', label: 'Biggest payout' },
  { key: 'streak', label: 'Hottest streaks' },
];

function Seg<T extends string | number>({ value, options, onChange }: { value: T; options: { v: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg small">
      {options.map((o) => (
        <button type="button" key={String(o.v)} className={o.v === value ? 'on' : ''} onClick={() => onChange(o.v)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

const STREAK_LENGTHS = [3, 5, 10, 15, 20];

export function Builder({
  initialTab = 'build',
  initialSport = 'nba',
  initialBoardMin = 3,
}: {
  initialTab?: Tab;
  initialSport?: Sport;
  initialBoardMin?: number;
} = {}) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [sport, setSport] = useState<Sport>(initialSport);
  const [stats, setStats] = useState<string[]>([]);
  const [lineType, setLineType] = useState<'both' | 'main' | 'alt'>('both');
  const [side, setSide] = useState<'any' | 'Over' | 'Under'>('any');
  const [legs, setLegs] = useState(3);
  const [sort, setSort] = useState<SortMode>('probability');
  const [minStreak, setMinStreak] = useState(0);
  const [h2h, setH2h] = useState(false);
  const [odds, setOdds] = useState('any');
  const [who, setWho] = useState('');

  const [ticket, setTicket] = useState<TicketView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // Custom builds left in the 24-hour window (null = unlimited or not known yet); limitHit = show the upgrade link.
  const [buildsLeft, setBuildsLeft] = useState<number | null>(null);
  const [limitHit, setLimitHit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [streaks, setStreaks] = useState<StreakRow[] | null>(null);
  const [ladder, setLadder] = useState<{ subject: string; stat: string; rows: LegView[] } | null>(null);
  const [ladderQuery, setLadderQuery] = useState({ subject: '', stat: 'points' });
  const [slip, setSlip] = useState<LegView[]>([]);
  // Streak board: its own minimum streak and sort, filters folded away until asked for.
  const [boardMin, setBoardMin] = useState(STREAK_LENGTHS.includes(initialBoardMin) ? initialBoardMin : 3);
  const [boardSort, setBoardSort] = useState<StreakSort>('streak');
  const [showFilters, setShowFilters] = useState(false);
  const [boardBusy, setBoardBusy] = useState(false);
  const boardReq = useRef(0);

  const filters = useMemo<Partial<CustomRequest>>(() => {
    const search = who
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      statKeys: stats.length ? stats : undefined,
      lineTypes: lineType === 'both' ? undefined : [lineType],
      side: side === 'any' ? undefined : side,
      minStreak: minStreak || undefined,
      minH2H: h2h ? 0.7 : undefined,
      search: search.length ? search : undefined,
      ...ODDS[odds].range,
    };
  }, [stats, lineType, side, minStreak, h2h, odds, who]);

  // Switching sport resets sport-specific choices.
  useEffect(() => {
    setStats([]);
    setTicket(null);
    setStreaks(null);
    setLadder(null);
    setSlip([]);
    setLadderQuery({ subject: '', stat: DEFAULT_LADDER_STAT[sport] });
  }, [sport]);

  async function build(legIds?: string[]) {
    setBusy(true);
    setErr(null);
    setTicket(null);
    try {
      const res = await fetch('/api/build', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sport, request: legIds ? { legs: legIds.length, legIds } : { ...filters, legs, sort } }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErr(data.error ?? 'Something went wrong');
        if (data.limit) {
          setLimitHit(true);
          setBuildsLeft(0);
        }
      } else {
        setLimitHit(false);
        setBuildsLeft(typeof data.buildsLeft === 'number' ? data.buildsLeft : null);
        setTicket(data.ticket);
        if (data.short) setErr(`Only ${data.ticket.legs.length} legs matched. Loosen a filter for more.`);
        if (legIds) setSlip([]);
      }
    } catch {
      setErr('Network error');
    }
    setBusy(false);
  }

  const loadStreaks = useCallback(async () => {
    const id = (boardReq.current ?? 0) + 1;
    boardReq.current = id;
    setBoardBusy(true);
    setErr(null);
    try {
      const q = encodeURIComponent(JSON.stringify({ ...filters, minStreak: boardMin }));
      const res = await fetch(`/api/lines?sport=${sport}&mode=streaks&sort=${boardSort}&q=${q}`);
      const data = await res.json();
      if (id !== boardReq.current) return; // a newer filter change is already loading
      if (!res.ok) setErr(data.error ?? 'Could not load streaks');
      else setStreaks(data.items ?? []);
    } catch {
      if (id === boardReq.current) setErr('Network error');
    }
    if (id === boardReq.current) setBoardBusy(false);
  }, [filters, boardMin, boardSort, sport]);

  async function openLadder(subject: string, stat: string) {
    setTab('ladder');
    setLadderQuery({ subject, stat });
    setBusy(true);
    const res = await fetch(`/api/lines?sport=${sport}&mode=ladder&subject=${encodeURIComponent(subject)}&stat=${stat}`);
    const data = await res.json();
    setLadder({ subject, stat, rows: data.ladder ?? [] });
    setBusy(false);
  }

  // The board updates by itself as filters change (short pause so typing a name doesn't spam requests).
  useEffect(() => {
    if (tab !== 'streaks') return;
    const t = setTimeout(() => void loadStreaks(), streaks === null ? 0 : 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, loadStreaks]);

  const activeFilters = stats.length + (lineType !== 'both' ? 1 : 0) + (odds !== 'any' ? 1 : 0) + (h2h ? 1 : 0) + (who.trim() ? 1 : 0);
  function resetFilters() {
    setStats([]);
    setLineType('both');
    setOdds('any');
    setH2h(false);
    setWho('');
  }

  function toggleSlip(l: LegView) {
    if (!l.id) return;
    setSlip((s) => (s.some((x) => x.id === l.id) ? s.filter((x) => x.id !== l.id) : [...s, l].slice(0, 15)));
  }
  const inSlip = (l: LegView) => slip.some((x) => x.id === l.id);
  const slipDecimal = slip.reduce((d, l) => d * americanToDecimal(l.price), 1);
  const slipProb = slip.reduce((p, l) => p * l.modelProb, 1);

  // Mix offers every team sport's line types (the same stat name across sports counts once). Fights stay out of Mix.
  const choices =
    sport === 'mix'
      ? [...new Map((['nba', 'nfl', 'nhl'] as const).flatMap((s) => LINE_CHOICES[s]).map((c) => [c.statKey, c])).values()]
      : LINE_CHOICES[sport];
  const groups = [...new Set(choices.map((c) => c.group))];
  const fights = sport === 'mma';
  const tier = TIERS[tierForLegs(legs)];

  const filterPanel = (forBoard: boolean) => (
    <div className="card stack tight">
      <label className="lbl">Line types {stats.length ? `(${stats.length})` : '(all)'}</label>
      {groups.map((g) => (
        <div className="chipset" key={g}>
          {choices
            .filter((c) => c.group === g)
            .map((c) => (
              <button
                type="button"
                key={c.statKey}
                className={`pick ${stats.includes(c.statKey) ? 'on' : ''}`}
                onClick={() => setStats((s) => (s.includes(c.statKey) ? s.filter((x) => x !== c.statKey) : [...s, c.statKey]))}
              >
                {c.label}
              </button>
            ))}
        </div>
      ))}
      <label className="lbl">Lines</label>
      <Seg value={lineType} onChange={setLineType} options={[{ v: 'both', label: 'Main + Alt' }, { v: 'main', label: 'Main only' }, { v: 'alt', label: 'Alt only' }]} />
      {!forBoard && (
        <>
          <label className="lbl">Active streak</label>
          <Seg value={minStreak} onChange={setMinStreak} options={[{ v: 0, label: 'Any' }, ...STREAK_LENGTHS.map((n) => ({ v: n, label: `${n}+` }))]} />
        </>
      )}
      <label className="lbl">Odds per leg</label>
      <Seg value={odds} onChange={setOdds} options={Object.entries(ODDS).map(([v, o]) => ({ v, label: o.label }))} />
      {!fights && (
        <label className="toggle">
          <input type="checkbox" checked={h2h} onChange={(e) => setH2h(e.target.checked)} /> Owns the matchup (hit 70%+ vs this opponent)
        </label>
      )}
      <input
        placeholder={fights ? 'Fighter (comma separated, optional)' : 'Team or player (comma separated, optional)'}
        value={who}
        onChange={(e) => setWho(e.target.value)}
      />
    </div>
  );

  return (
    <div className="stack">
      <div className="seg">
        {SPORT_TABS.map(([s, label]) => (
          <button type="button" key={s} className={s === sport ? 'on' : ''} onClick={() => setSport(s)}>
            {label}
          </button>
        ))}
      </div>
      {fights && (
        <p className="muted small">
          Fights are Build only: no premade picks. Lines cover the next week&apos;s UFC and PFL cards, one leg per fight per ticket.
          Method and distance lines are model-priced: take them at the listed price or better.
        </p>
      )}
      {/* Overs-only / Unders-only applies to every tab: build, streak board and ladders. */}
      <div className="side-switch" role="group" aria-label="Which side">
        {(
          [
            ['any', 'All lines'],
            ['Over', 'Overs only'],
            ['Under', 'Unders only'],
          ] as const
        ).map(([v, label]) => (
          <button type="button" key={v} className={`${side === v ? 'on' : ''} side-${v}`} onClick={() => setSide(v)} aria-pressed={side === v}>
            {label}
          </button>
        ))}
      </div>
      <div className="tabs">
        {(
          [
            ['build', 'Build'],
            ['streaks', '🔥 Streaks'],
            ['ladder', 'Line ladder'],
            ['slip', `My slip${slip.length ? ` (${slip.length})` : ''}`],
          ] as [Tab, string][]
        ).map(([k, label]) => (
          <button type="button" key={k} className={`${tab === k ? 'on' : ''} ${k === 'streaks' ? 'hot-tab' : ''}`} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'build' && filterPanel(false)}

      {tab === 'build' && (
        <>
          <div className="card stack tight">
            <label className="lbl">
              Legs: <strong>{legs}</strong> <span className="muted">· {tier.label}</span>
            </label>
            <input type="range" min={1} max={15} value={legs} onChange={(e) => setLegs(Number(e.target.value))} />
            <label className="lbl">Optimize for</label>
            <Seg value={sort} onChange={setSort} options={SORTS.map((s) => ({ v: s.key, label: s.label }))} />
          </div>
          <button type="button" className="btn primary big" disabled={busy} onClick={() => build()}>
            {busy ? 'Crunching…' : 'Build my ticket'}
          </button>
        </>
      )}

      {tab === 'streaks' && (
        <>
          <div className="board-bar">
            <div className="grow">
              <strong>{streaks ? `${streaks.length} live streak${streaks.length === 1 ? '' : 's'}` : 'Live streaks'}</strong>
              <div className="muted small">
                {boardBusy ? 'Updating…' : `${boardMin}+ straight · ${BOARD_SORTS.find((o) => o.key === boardSort)?.label.toLowerCase()} first${activeFilters ? ` · ${activeFilters} filter${activeFilters === 1 ? '' : 's'}` : ''}`}
              </div>
            </div>
            <button type="button" className={`btn small ${showFilters ? 'primary' : ''}`} onClick={() => setShowFilters(!showFilters)} aria-expanded={showFilters}>
              {showFilters ? 'Done' : `Customize${activeFilters ? ` (${activeFilters})` : ''}`}
            </button>
          </div>
          <div className="streak-lengths" role="group" aria-label="Streak length">
            <span className="lbl">In a row</span>
            <Seg value={boardMin} onChange={setBoardMin} options={STREAK_LENGTHS.map((n) => ({ v: n, label: `${n}+` }))} />
          </div>
          <Seg value={boardSort} onChange={setBoardSort} options={BOARD_SORTS.map((o) => ({ v: o.key, label: o.label }))} />
          {showFilters && (
            <>
              {filterPanel(true)}
              {activeFilters > 0 && (
                <button type="button" className="link" onClick={resetFilters}>
                  Clear filters
                </button>
              )}
            </>
          )}
          {streaks?.length === 0 && !boardBusy && (
            <div className="empty">No live {boardMin}+ streaks match these filters. Try a shorter streak or fewer line types.</div>
          )}
          <div className={`stack ${boardBusy ? 'dim' : ''}`}>
            {streaks?.map((s) => (
              <div className="card streak" key={s.key}>
                <div className="streak-head">
                  <div className="grow">
                    <strong>{s.subject === 'Game' || s.subject === 'Fight' ? s.matchup : s.subject}</strong>
                    <div className="muted small">
                      {STAT_LABELS[s.statKey] ?? s.statKey}
                      {sideText(s.statKey, s.side as 'Over' | 'Under') ? ` ${sideText(s.statKey, s.side as 'Over' | 'Under')}` : ''} · {s.matchup}
                    </div>
                  </div>
                  <span className="streak-count">
                    {s.streak}
                    <small>straight</small>
                  </span>
                </div>
                <StreakLine tag="Best payout" hot l={s.best} onAdd={toggleSlip} added={inSlip(s.best)} />
                {s.safest.id !== s.best.id && <StreakLine tag="Safest" l={s.safest} onAdd={toggleSlip} added={inSlip(s.safest)} />}
                {s.main && s.main.id !== s.best.id && s.main.id !== s.safest.id && <StreakLine tag="Main line" l={s.main} onAdd={toggleSlip} added={inSlip(s.main)} />}
                <button type="button" className="link" onClick={() => openLadder(s.subject, s.statKey)}>
                  Full ladder
                </button>
              </div>
            ))}
          </div>
        </>
      )}

      {tab === 'ladder' && (
        <>
          <div className="card stack tight">
            <input
              placeholder={LADDER_HINT[sport]}
              value={ladderQuery.subject}
              onChange={(e) => setLadderQuery({ ...ladderQuery, subject: e.target.value })}
            />
            <select value={ladderQuery.stat} onChange={(e) => setLadderQuery({ ...ladderQuery, stat: e.target.value })}>
              {choices.map((c) => (
                <option key={c.statKey} value={c.statKey}>
                  {c.label}
                </option>
              ))}
            </select>
            <p className="muted small">
              {fights ? 'Total rounds and goes the distance: type either fighter.' : 'Team totals and spreads: a team name works. Game totals: type Game or either team.'}
            </p>
            <button type="button" className="btn" disabled={busy || !ladderQuery.subject} onClick={() => openLadder(ladderQuery.subject, ladderQuery.stat)}>
              Show the ladder
            </button>
          </div>
          {ladder && (
            <div className="stack">
              <h3>
                {ladder.subject} · {STAT_LABELS[ladder.stat] ?? ladder.stat}
              </h3>
              {ladder.rows.length === 0 && <div className="empty">No lines found today. Check the spelling, or this market isn&apos;t posted yet.</div>}
              <LegHead addable />
              <ul className="legs">
                {ladder.rows.filter((l) => side === 'any' || SIDELESS.has(l.statKey ?? '') || (l.side ?? l.track?.side ?? (/\bUnder\b/.test(l.selection) ? 'Under' : 'Over')) === side).map((l) => (
                  <Leg key={l.id} l={l} action={{ on: inSlip(l), onClick: () => toggleSlip(l) }} />
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      {tab === 'slip' && (
        <div className="stack">
          {slip.length === 0 ? (
            <div className="empty">Tap + on any line in the Streak board or Line ladder to hand-pick your own ticket. The model grades it; tap Track if you want it on your Record.</div>
          ) : (
            <>
              <div className="card">
                <div className="row between">
                  <strong>
                    {slip.length} legs · {fmtOdds(decimalToAmerican(slipDecimal))}
                  </strong>
                  <span className="muted">model {fmtPct(slipProb, slipProb < 0.1 ? 1 : 0)}</span>
                </div>
              </div>
              <LegHead addable />
              <ul className="legs">
                {slip.map((l) => (
                  <Leg key={l.id} l={l} action={{ on: true, onClick: () => toggleSlip(l) }} />
                ))}
              </ul>
              <button type="button" className="btn primary big" disabled={busy} onClick={() => build(slip.map((l) => l.id!).filter(Boolean))}>
                {busy ? 'Building…' : 'Build this slip'}
              </button>
            </>
          )}
        </div>
      )}

      {err && <p className="notice">{err}</p>}
      {limitHit && (
        <a className="btn primary small" href="/subscribe">
          Get unlimited builds
        </a>
      )}
      {!limitHit && buildsLeft !== null && buildsLeft <= 5 && (
        <p className="muted small">
          {buildsLeft} custom build{buildsLeft === 1 ? '' : 's'} left in the next 24 hours.{' '}
          <a href="/subscribe">Unlimited with the 6-month or yearly plan</a>
        </p>
      )}
      {ticket && <TicketCard t={ticket} title={`Your ${TIERS[ticket.tier].label} ticket`} />}
    </div>
  );
}

function StreakLine({ tag, l, hot, onAdd, added }: { tag: string; l: LegView; hot?: boolean; onAdd: (l: LegView) => void; added: boolean }) {
  return (
    <div className="streak-row">
      <span className={`tag ${hot ? 'hot' : ''}`}>{tag}</span>
      <div className="grow">
        <div>
          {l.selection} <strong>{fmtOdds(l.price)}</strong>
        </div>
        <div className="muted small">
          {l.streak} straight · L10 {l.hitL10}
          {l.h2h ? ` · H2H ${l.h2h}` : ''} · model {fmtPct(l.modelProb)} · edge {(l.edge * 100).toFixed(1)}%
        </div>
      </div>
      <button type="button" className={`add ${added ? 'on' : ''}`} onClick={() => onAdd(l)} aria-label="Add to slip">
        {added ? '✓' : '+'}
      </button>
    </div>
  );
}
