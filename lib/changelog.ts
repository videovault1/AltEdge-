// "What's new": shown once to members when they come back after a change to how the app works.
// Add an entry (newest first) for every change a member would notice: a new tab, a moved feature, a new setting.
// `at` is when it went live; members who joined after it never see it.

export interface Update {
  at: string;
  title: string;
  items: string[];
}

export const UPDATES: Update[] = [
  {
    at: '2026-12-31T05:15:00Z',
    title: 'Faster and smoother',
    items: [
      'Picks opens faster: your tickets show first and the challenge cards fill in right after.',
      'Risk tabs (Super Safe to Very Risky) switch instantly, and switching sport keeps the tab you\u2019re on.',
      'Smoother scrolling on phones, and the Plus Money Play now always opens on top. Close it with the X, the Close button, or a tap outside.',
    ],
  },
  {
    at: '2026-12-22T04:30:00Z',
    title: 'Notifications, Open in my app, and your stats',
    items: [
      'Notifications: turn them on in Settings to hear when today\u2019s picks post and when a bet you track wins. On iPhone, add AltEdge to your Home Screen first.',
      'Open in my app: with your sportsbook set, every open ticket has a button that jumps to that app.',
      'Your stats (top of Record): your all-time record, legs hit, units, streaks, and hit rates by sport and bet type from the bets you track.',
    ],
  },
  {
    at: '2026-12-22T03:30:00Z',
    title: 'A cleaner look, faster screens, and the Plus Money Play',
    items: [
      'Fresh design: softer cards, cleaner buttons and tabs, and screens that show up instantly while they load.',
      'Plus Money Play (button at the top of Picks): one 4-6 leg ticket a day paying +5000 or more, built from the plus-money lines most likely to hit across the NBA, NFL and NHL, game totals first. It explains why each leg has a real chance. It opens once by itself each day; tap the button any time to see it again.',
    ],
  },
  {
    at: '2026-12-16T08:45:00Z',
    title: 'Plans: unlimited builds on 6-month and yearly',
    items: [
      'Custom builds (Build, your slip and AI-built tickets) are now 20 in any 24 hours. Build shows how many you have left once you get close.',
      'New 6-month plan ($49.99) and yearly ($79.99) come with unlimited builds. Monthly stays $9.99 with 20 a day. See Plans to switch.',
    ],
  },
  {
    at: '2026-12-16T08:30:00Z',
    title: 'New: NBA Unders Ladder, and reasons in plain English',
    items: [
      'NBA Unders Ladder (on Picks, under the Daily Challenge): one NBA pick a day near -500, only game total unders, team total unders or spreads, with a plain-English "why this one". Tap Start now to ride it for 10, 20 or 30 days.',
      'Every pick\u2019s reasons now read like a person wrote them: what we expect against the line and how much room that leaves, how often it has hit, the matchup, and what the sportsbooks think.',
    ],
  },
  {
    at: '2026-12-14T23:30:00Z',
    title: 'New: Daily Challenge, your sportsbook and Streaks',
    items: [
      'Daily Challenge (top of Picks): tap Start now with $10, $100 or $1,000. Ride the daily pick, or make your own (up to 3 lines, each -500 or shorter). Your run is tracked from the day you start.',
      'My sportsbook: pick the app you bet on at the top of Picks or in Settings. Picks show that app’s lines and prices, and Build, Streaks and the AI only use lines it carries.',
      'Streaks has its own tab, plus a Streak ladder on Picks: filter by 3, 5, 10, 15 or 20+ in a row.',
      'Picks now rank by chance to win first; price only breaks near-ties.',
    ],
  },
];

/** Updates this member hasn't seen: newer than the last one they dismissed, or than their sign-up. */
export function unseenUpdates(seenAt: string | null | undefined, joinedAt: string): Update[] {
  const since = new Date(seenAt ?? joinedAt).getTime();
  return UPDATES.filter((u) => new Date(u.at).getTime() > since);
}
