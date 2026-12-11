// Game-day weather at NFL stadiums (National Weather Service forecast grids) and what it does to the numbers.
// Domes and closed retractable roofs are skipped. Neutral-site games (London, Mexico City...) are skipped
// unless ESPN's venue matches the home team's stadium.
import { getJson, memoize } from './http';

export type Roof = 'open' | 'dome' | 'retractable';
export interface Stadium {
  name: string;
  /** Words that identify the stadium in ESPN's venue name. */
  match: string[];
  lat: number;
  lon: number;
  roof: Roof;
}

/** Home stadiums by ESPN team abbreviation. */
export const NFL_STADIUMS: Record<string, Stadium> = {
  ARI: { name: 'State Farm Stadium', match: ['state farm'], lat: 33.5276, lon: -112.2626, roof: 'retractable' },
  ATL: { name: 'Mercedes-Benz Stadium', match: ['mercedes-benz stadium'], lat: 33.7554, lon: -84.4008, roof: 'retractable' },
  BAL: { name: 'M&T Bank Stadium', match: ['m&t bank'], lat: 39.278, lon: -76.6227, roof: 'open' },
  BUF: { name: 'Highmark Stadium', match: ['highmark'], lat: 42.7738, lon: -78.787, roof: 'open' },
  CAR: { name: 'Bank of America Stadium', match: ['bank of america'], lat: 35.2258, lon: -80.8528, roof: 'open' },
  CHI: { name: 'Soldier Field', match: ['soldier field'], lat: 41.8623, lon: -87.6167, roof: 'open' },
  CIN: { name: 'Paycor Stadium', match: ['paycor'], lat: 39.0955, lon: -84.5161, roof: 'open' },
  CLE: { name: 'Huntington Bank Field', match: ['huntington bank', 'cleveland browns stadium', 'firstenergy'], lat: 41.5061, lon: -81.6995, roof: 'open' },
  DAL: { name: 'AT&T Stadium', match: ['at&t stadium'], lat: 32.7473, lon: -97.0945, roof: 'retractable' },
  DEN: { name: 'Empower Field at Mile High', match: ['empower field', 'mile high'], lat: 39.7439, lon: -105.0201, roof: 'open' },
  DET: { name: 'Ford Field', match: ['ford field'], lat: 42.34, lon: -83.0456, roof: 'dome' },
  GB: { name: 'Lambeau Field', match: ['lambeau'], lat: 44.5013, lon: -88.0622, roof: 'open' },
  HOU: { name: 'NRG Stadium', match: ['nrg stadium'], lat: 29.6847, lon: -95.4107, roof: 'retractable' },
  IND: { name: 'Lucas Oil Stadium', match: ['lucas oil'], lat: 39.7601, lon: -86.1639, roof: 'retractable' },
  JAX: { name: 'EverBank Stadium', match: ['everbank', 'tiaa bank'], lat: 30.3239, lon: -81.6373, roof: 'open' },
  KC: { name: 'GEHA Field at Arrowhead Stadium', match: ['arrowhead'], lat: 39.0489, lon: -94.4839, roof: 'open' },
  LV: { name: 'Allegiant Stadium', match: ['allegiant'], lat: 36.0909, lon: -115.1833, roof: 'dome' },
  LAC: { name: 'SoFi Stadium', match: ['sofi'], lat: 33.9535, lon: -118.3392, roof: 'dome' },
  LAR: { name: 'SoFi Stadium', match: ['sofi'], lat: 33.9535, lon: -118.3392, roof: 'dome' },
  MIA: { name: 'Hard Rock Stadium', match: ['hard rock'], lat: 25.958, lon: -80.2389, roof: 'open' },
  MIN: { name: 'U.S. Bank Stadium', match: ['u.s. bank stadium', 'us bank stadium'], lat: 44.9737, lon: -93.2581, roof: 'dome' },
  NE: { name: 'Gillette Stadium', match: ['gillette'], lat: 42.0909, lon: -71.2643, roof: 'open' },
  NO: { name: 'Caesars Superdome', match: ['superdome'], lat: 29.9511, lon: -90.0812, roof: 'dome' },
  NYG: { name: 'MetLife Stadium', match: ['metlife'], lat: 40.8135, lon: -74.0745, roof: 'open' },
  NYJ: { name: 'MetLife Stadium', match: ['metlife'], lat: 40.8135, lon: -74.0745, roof: 'open' },
  PHI: { name: 'Lincoln Financial Field', match: ['lincoln financial'], lat: 39.9008, lon: -75.1675, roof: 'open' },
  PIT: { name: 'Acrisure Stadium', match: ['acrisure', 'heinz field'], lat: 40.4468, lon: -80.0158, roof: 'open' },
  SF: { name: "Levi's Stadium", match: ["levi's", 'levis stadium'], lat: 37.403, lon: -121.97, roof: 'open' },
  SEA: { name: 'Lumen Field', match: ['lumen'], lat: 47.5952, lon: -122.3316, roof: 'open' },
  TB: { name: 'Raymond James Stadium', match: ['raymond james'], lat: 27.9759, lon: -82.5033, roof: 'open' },
  TEN: { name: 'Nissan Stadium', match: ['nissan stadium'], lat: 36.1665, lon: -86.7713, roof: 'open' },
  WSH: { name: 'Northwest Stadium', match: ['northwest stadium', 'fedexfield', 'commanders field'], lat: 38.9078, lon: -76.8645, roof: 'open' },
};

/** Forecast for the hours a game is played. */
export interface KickoffWeather {
  /** Average sustained wind, mph. */
  wind: number;
  /** Strongest gust, mph. */
  gust: number;
  /** Lowest temperature, °F. */
  temp: number;
  /** Rain + melted snow over the game, inches. */
  precip: number;
  /** Snowfall over the game, inches. */
  snow: number;
}

// National Weather Service forecast grids (api.weather.gov): free, public domain, fine for a paid app,
// covers every US stadium. (Open-Meteo's free tier is non-commercial.)
const NWS = 'https://api.weather.gov';
const NWS_HEADERS = { 'user-agent': 'AltEdge (altedgepicks.com)', accept: 'application/geo+json' };

interface GridSeries {
  uom?: string;
  values?: { validTime: string; value: number | null }[];
}
interface NwsGrid {
  properties?: {
    temperature?: GridSeries;
    windSpeed?: GridSeries;
    windGust?: GridSeries;
    quantitativePrecipitation?: GridSeries;
    snowfallAmount?: GridSeries;
  };
}

const gridUrl = memoize(async (lat: number, lon: number): Promise<string> => {
  const p = await getJson<{ properties?: { forecastGridData?: string } }>(`${NWS}/points/${lat.toFixed(4)},${lon.toFixed(4)}`, {
    headers: NWS_HEADERS,
    revalidate: 86400,
    timeoutMs: 10000,
  });
  if (!p.properties?.forecastGridData) throw new Error('no NWS grid for this point');
  return p.properties.forecastGridData;
}, 24 * 3600e3);

const grid = memoize(async (lat: number, lon: number): Promise<NwsGrid> =>
  getJson<NwsGrid>(await gridUrl(lat, lon), { headers: NWS_HEADERS, revalidate: 1800, timeoutMs: 12000 }),
);

/** ISO 8601 duration ("PT1H", "P1DT6H") in milliseconds. */
export function durationMs(d: string): number {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(d);
  if (!m) return 3600e3;
  return ((Number(m[1] ?? 0) * 24 + Number(m[2] ?? 0)) * 60 + Number(m[3] ?? 0)) * 60e3;
}

/** Each forecast value with the share of the game window it covers. */
function overlaps(series: GridSeries | undefined, from: number, to: number): { value: number; share: number; frac: number }[] {
  const out: { value: number; share: number; frac: number }[] = [];
  for (const v of series?.values ?? []) {
    if (v.value === null || !Number.isFinite(v.value)) continue;
    const [startIso, dur] = v.validTime.split('/');
    const s = new Date(startIso).getTime();
    const e = s + durationMs(dur ?? 'PT1H');
    const o = Math.min(e, to) - Math.max(s, from);
    if (o <= 0) continue;
    out.push({ value: v.value, share: o / (to - from), frac: o / (e - s) });
  }
  return out;
}

const kmhToMph = (x: number) => x * 0.621371;
const cToF = (x: number) => x * 1.8 + 32;
const mmToIn = (x: number) => x / 25.4;

/** The forecast over a game's ~3.5 hours from kickoff. */
export function summarizeGrid(g: NwsGrid, kickoffIso: string): KickoffWeather | undefined {
  const p = g.properties;
  if (!p) return undefined;
  const from = new Date(kickoffIso).getTime();
  const to = from + 3.5 * 3600e3;
  const wind = overlaps(p.windSpeed, from, to);
  if (!wind.length) return undefined;
  const r1 = (x: number) => Math.round(x * 10) / 10;
  const covered = wind.reduce((s, w) => s + w.share, 0) || 1;
  const gusts = overlaps(p.windGust, from, to).map((x) => x.value);
  const temps = overlaps(p.temperature, from, to).map((x) => x.value);
  const sumAmount = (s?: GridSeries) => overlaps(s, from, to).reduce((t, x) => t + x.value * x.frac, 0);
  return {
    wind: r1(kmhToMph(wind.reduce((s, w) => s + w.value * w.share, 0) / covered)),
    gust: r1(kmhToMph(Math.max(0, ...gusts))),
    temp: r1(cToF(temps.length ? Math.min(...temps) : 15)),
    precip: Math.round(mmToIn(sumAmount(p.quantitativePrecipitation)) * 100) / 100,
    snow: r1(mmToIn(sumAmount(p.snowfallAmount))),
  };
}

/** Weather for an NFL game at the home team's stadium, or undefined for domes, neutral sites or no forecast. */
export async function nflGameWeather(
  homeAbbr: string,
  kickoffIso: string,
  venue?: { name?: string; indoor?: boolean },
): Promise<{ stadium: Stadium; weather: KickoffWeather } | undefined> {
  const stadium = NFL_STADIUMS[homeAbbr.toUpperCase()];
  if (!stadium || stadium.roof !== 'open') return undefined;
  if (venue?.indoor) return undefined;
  if (venue?.name && !stadium.match.some((m) => venue.name!.toLowerCase().includes(m))) return undefined; // neutral site
  const weather = summarizeGrid(await grid(stadium.lat, stadium.lon), kickoffIso);
  return weather ? { stadium, weather } : undefined;
}

/** How a game's weather moves projections: points off the game total, and multipliers by stat family. */
export interface WeatherImpact {
  /** Points added to the game total (negative = fewer). Split evenly for team totals; spreads untouched. */
  total: number;
  /** Passing and receiving yards. */
  pass: number;
  receive: number;
  /** Receptions and completions (completion rate drops less than yardage). */
  catches: number;
  rush: number;
  notes: string[];
}

/**
 * From the NFL weather research (see the report): sustained wind is what matters. Below ~10 mph nothing;
 * totals fall ~0.4 points per mph above 10 (about -2 at 15, -4 at 20, -8 at 30); passing loses ~0.3% of
 * its yards per mph from 10 to 20 mph and much more above 20 (about -25% at 30). Steady rain costs ~3
 * points and ~8% of passing; snow mostly moves passing (-11%) into rushing. Cold alone does nothing
 * (markets over-penalize it), so it isn't used.
 */
export function weatherImpact(w: KickoffWeather): WeatherImpact | undefined {
  let total = 0;
  let pass = 1;
  let rush = 1;
  const notes: string[] = [];
  if (w.wind >= WEATHER.windStart) {
    const mph = Math.min(w.wind, WEATHER.windCap);
    total -= WEATHER.ptsPerMph * (mph - WEATHER.windStart);
    pass *= 1 - WEATHER.passPerMph * (Math.min(mph, 20) - WEATHER.windStart) - WEATHER.passPerMphOver20 * Math.max(0, mph - 20);
    if (mph >= 15) rush *= 1 + WEATHER.windRush;
    notes.push(`Wind ${Math.round(w.wind)} mph (gusts ${Math.round(w.gust)}) at kickoff: fewer points and passing yards`);
  }
  if (w.snow >= WEATHER.snowIn) {
    total -= WEATHER.snowPts;
    pass *= 1 - WEATHER.snowPass;
    rush *= 1 + WEATHER.snowRush;
    notes.push(`Snow in the forecast (${w.snow} in): passing down, rushing up`);
  } else if (w.precip >= WEATHER.rainIn) {
    total -= WEATHER.rainPts;
    pass *= 1 - WEATHER.rainPass;
    notes.push(`Steady rain in the forecast (${w.precip} in): fewer points and passing yards`);
  }
  if (!notes.length) return undefined;
  pass = Math.max(1 - WEATHER.maxPass, pass);
  return { total: Math.max(-WEATHER.maxPts, total), pass, receive: pass, catches: 1 - (1 - pass) / 2, rush, notes };
}

/** Tunable weather effects (points per game, share of yards). */
export const WEATHER = {
  windStart: 10,
  windCap: 30,
  ptsPerMph: 0.4,
  passPerMph: 0.003,
  passPerMphOver20: 0.02,
  windRush: 0.02,
  rainIn: 0.15,
  rainPts: 3,
  rainPass: 0.08,
  snowIn: 0.5,
  snowPts: 1,
  snowPass: 0.11,
  snowRush: 0.08,
  maxPts: 9,
  maxPass: 0.3,
};
