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
