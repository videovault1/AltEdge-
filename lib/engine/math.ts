// Odds conversions and the small amount of statistics the engine needs.

export function americanToDecimal(american: number): number {
  return american > 0 ? 1 + american / 100 : 1 + 100 / -american;
}

export function decimalToAmerican(decimal: number): number {
  if (decimal <= 1) return -100000;
  return decimal >= 2 ? Math.round((decimal - 1) * 100) : Math.round(-100 / (decimal - 1));
}

export function impliedProb(american: number): number {
  return american > 0 ? 100 / (american + 100) : -american / (-american + 100);
}

/** Remove the bookmaker's margin from a two-way market. */
export function devig(priceA: number, priceB: number): number {
  const a = impliedProb(priceA);
  const b = impliedProb(priceB);
  return a / (a + b);
}

export function formatAmerican(american: number): string {
  return american > 0 ? `+${american}` : `${american}`;
}

export function mean(xs: number[]): number {
  if (!xs.length) return 0;
  return xs.reduce((s, x) => s + x, 0) / xs.length;
}

export function stdev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

export function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

/** Standard normal CDF (Zelen & Severo / A&S 26.2.17, |error| < 7.5e-8). */
export function normalCdf(z: number): number {
  if (z < -8) return 0;
  if (z > 8) return 1;
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp((-z * z) / 2);
  const p =
    d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z > 0 ? 1 - p : p;
}

/** P(X > line) for X ~ Normal(mu, sigma). Lines are almost always x.5, so no continuity fix is needed. */
export function probOverNormal(line: number, mu: number, sigma: number): number {
  if (sigma <= 0) return mu > line ? 1 : 0;
  return 1 - normalCdf((line - mu) / sigma);
}

/** P(X > line) for X ~ Poisson(lambda), i.e. P(X >= floor(line) + 1). */
export function probOverPoisson(line: number, lambda: number): number {
  const k = Math.floor(line) + 1; // need at least k
  if (k <= 0) return 1;
  if (lambda <= 0) return 0;
  let term = Math.exp(-lambda);
  let cdf = term; // P(X = 0)
  for (let i = 1; i < k; i++) {
    term *= lambda / i;
    cdf += term;
  }
  return clamp(1 - cdf, 0, 1);
}

/** Exponential recency weights: the newest game has weight 1, halving every `halfLife` games. */
export function recencyWeights(n: number, halfLife: number): number[] {
  return Array.from({ length: n }, (_, i) => Math.pow(0.5, i / halfLife));
}

export function weightedMean(xs: number[], ws: number[]): number {
  let s = 0;
  let w = 0;
  for (let i = 0; i < xs.length; i++) {
    s += xs[i] * ws[i];
    w += ws[i];
  }
  return w ? s / w : 0;
}

export function round(x: number, dp = 1): number {
  const f = Math.pow(10, dp);
  return Math.round(x * f) / f;
}

export function pct(x: number, dp = 0): string {
  return `${round(x * 100, dp)}%`;
}
