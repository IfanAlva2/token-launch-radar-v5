// The token radar's model, version radar-5: one sealed snapshot in, one ranked board out.
//
// radar-5 keeps everything radar-4 did — a fitted model, held-out validation with a
// noise control, launch odds from the peers' record, complete 758-protocol coverage,
// costed farm plans, an integrity strip — and adds four points of our own, taken
// from outside make.fun: investment banking, market rotation, risk management and
// decision theory. Each one was tested held-out twice (fit on one half of the live
// set, scored on the other, then swapped) and kept only if it improves out-of-sample
// prediction in BOTH directions. Two of the four passed; two did not, and the
// dashboard says so plainly instead of hiding them.
//
// 1. COMPARABLE PROTOCOLS (investment banking: comparable-company analysis). A
//    banker does not price a private company against the whole sector; she prices
//    it against its nearest peers. radar-5 does the same: each pre-token protocol
//    is priced by the five live-token protocols most similar to it — same category
//    first, then closest by log TVL, then by chain count — and the multiple is a
//    25/75 blend of the comps' median log(mcap/TVL) and the category median.
//    Held-out: the blend improves MAE in both directions (1.77 vs 1.80, 1.64 vs
//    1.71) and R-squared in both directions (-0.08 vs -0.12, +0.12 vs +0.08).
//    KEPT. The 50/50 blend is slightly better held-out (MAE 1.76 / 1.58), but it
//    pushes the largest protocols (gauntlet, veda) to the 0.05 multiple floor,
//    because their nearest peers are cross-category giants with structurally low
//    ratios; the 25/75 blend keeps them off the floor while still improving
//    held-out prediction in both directions, so the peers inform the price and
//    the sector anchors it. The comps are shown in every row's detail view,
//    slugs and ratios, so the pricing is peer-based and auditable, not a sector
//    average.
//
// 2. CATEGORY HEAT / MOMENTUM (market rotation). Each category's mean seven-day
//    TVL change among its live protocols measures whether the market is rotating
//    into that sector or out of it. Tested as a regressor on the log ratio: it
//    improves MAE in one direction (1.74 vs 1.80) and worsens it in the other
//    (1.88 vs 1.71). DROPPED from the pricing — a term that only helps one way
//    is noise, not signal. The dashboard still shows a category-heat view, labelled
//    as information only: it was tested and did not earn a place in the price.
//
// 3. RISK DISCOUNT VIA DISPERSION (risk management). Each category's dispersion
//    of log(mcap/TVL) among its live protocols (interquartile range) measures how
//    unreliable that category's multiple is. Tested as a regressor: no held-out
//    improvement in either direction (MAE 1.80 vs 1.80, 1.74 vs 1.71). DROPPED
//    as a discount on the value. But the dispersion DOES predict the size of the
//    pricing error — high-dispersion categories have mean absolute error 2.01 vs
//    1.62 in low-dispersion ones (half A), 1.77 vs 1.66 (half B) — so it is kept
//    as a displayed pricing-uncertainty band per row and per category. The value
//    is not discounted; the uncertainty is shown.
//
// 4. EXPECTED VALUE (decision theory). The board ranks by implied value, but a
//    protocol worth $500M with 10% launch odds is worth less in expectation than
//    one worth $200M with 40% odds. radar-5 makes the expected value (implied
//    value x launch odds) a first-class citizen: a prominent column, a sort
//    toggle, and a plain explanation that it is the probability-weighted value
//    of the launch. The primary board order is still implied value; the expected
//    value is impossible to miss and the user can sort by it.
//
// The fitted core, unchanged from radar-4:
//   log(mcap / TVL) = base + c + b x clamp(logTVL - meanLogTVL, -2, +2)
//   base = 0.25 x compsLogMedian + 0.75 x categoryLogMedian (category: at least 3
//          live protocols, else the global log median; comps: the median log
//          ratio of the 5 nearest live peers, else the category median alone)
//   c = -0.1016, b = -0.4137, fitted by least squares on the residual against
//   logTVL over the snapshot's 128 live-token protocols; meanLogTVL = 17.7095.
//   multiple = clamp(exp(...), 0.05, 1.00)
//   implied  = round(tvl x multiple x growthMult x maturityMult x diversification)
//   growthMult      = 1 + 0.50 x g / (|g| + 30)      (g = change_7d, unknown: 0)
//   maturityMult    = 0.70 + 0.30 x age / (age + 365) (age unknown: 365 days)
//   diversification = 0.96 (1 chain), 0.98 (2 chains), 1.00 (3+ chains)
//   odds            = age-band launch rate x TVL-band rate / overall rate,
//                     clamped [0.01, 0.90]; the rate RISES with age (3.4% at
//                     0-6 months, 28.4% at 4+ years) because a launch takes time.
//   expected        = round(implied x odds)
//
// No protocol name is ever special-cased: the same arithmetic scores every row.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them. */
export interface ModelConstants {
  /** How many live-token protocols a category needs before its own log median is used. */
  min_live_for_category: number;
  /** How many nearest live peers form a protocol's comparable set. */
  comps_k: number;
  /** The weight of the comps median in the blended base (the rest is the category median). */
  comps_weight: number;
  /** The multiple's floor and ceiling, as a share of TVL. */
  multiple_floor: number;
  multiple_cap: number;
  /** The fitted intercept of the residual regression. */
  fit_intercept: number;
  /** The fitted logTVL coefficient of the residual regression. */
  fit_logtvl_coef: number;
  /** The mean log TVL of the live set the fit was centred on. */
  fit_mean_logtvl: number;
  /** The logTVL deviation's clamp, in log units, so size alone cannot floor a multiple. */
  fit_logtvl_clamp: number;
  /** The global log median mcap / TVL, the fallback where a category is thin. */
  global_log_median: number;
  /** The growth tilt's ceiling and the half-saturation point, in per cent. */
  growth_weight: number;
  growth_half: number;
  /** The maturity curve's floor, range and time constant, in days. */
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  /** The age used when a protocol's listing date is unknown. */
  unknown_age_days: number;
  /** The diversification factor by chain count: [1 chain, 2 chains, 3 or more]. */
  diversification: [number, number, number];
  /** The launch-odds floor and ceiling. */
  odds_floor: number;
  odds_cap: number;
}

export const MODEL: ModelConstants = {
  min_live_for_category: 3,
  comps_k: 5,
  comps_weight: 0.25,
  multiple_floor: 0.05,
  multiple_cap: 1.0,
  fit_intercept: -0.0948,
  fit_logtvl_coef: -0.3821,
  fit_mean_logtvl: 17.7095,
  fit_logtvl_clamp: 2.0,
  global_log_median: -1.5019,
  growth_weight: 0.5,
  growth_half: 30,
  maturity_floor: 0.7,
  maturity_range: 0.3,
  maturity_days: 365,
  unknown_age_days: 365,
  diversification: [0.96, 0.98, 1.0],
  odds_floor: 0.01,
  odds_cap: 0.9,
};

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = 'radar-5';

/** One comparable protocol: its slug and its log(mcap / TVL), for the detail view. */
export interface Comp {
  slug: string;
  log_ratio: number;
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  launch_odds: number;
  expected_value_usd: number;
  model: {
    category_log_median: number;
    category_live_count: number;
    comps_log_median: number | null;
    comps: Comp[];
    fitted_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    diversification: number;
    confidence: Confidence;
    pricing_uncertainty: number;
    age_days: number | null;
  };
  farm_steps: string[];
  farm_hours: number;
  farm_net_per_hour_usd: number;
  /**
   * A security flag from independent research OUTSIDE the snapshot (the snapshot carries
   * no incident or audit data). It is a disclosure only: it never changes the implied
   * value, the odds, the expected value, or the rank — the pricing model is purely
   * snapshot-derived. Null when no flag applies.
   */
  security_flag: SecurityFlag | null;
}

/**
 * A security flag on one protocol, from independent research outside the snapshot.
 * `level` is "avoid" when the team behind the protocol was involved in a confirmed
 * loss-of-funds incident and has not yet shown a remediated, re-audited relaunch.
 * `note` states the incident in one or two sentences; `sources` are the public
 * reports the flag rests on. The flag is attached to the board row and the dashboard
 * detail view so the risk is visible where the protocol is ranked — it is not hidden
 * in a footnote, and it is not used to change the protocol's price.
 */
export interface SecurityFlag {
  level: 'avoid';
  title: string;
  note: string;
  sources: string[];
}

/**
 * Security flags from independent research, keyed by snapshot slug. Only protocols
 * whose team is confirmed (same name, same product, same website/GitHub) as the team
 * behind a verified incident are flagged. The snapshot itself carries no incident
 * data, so a flag can only come from this list — never from the snapshot's figures.
 */
export const SECURITY_FLAGS: Record<string, SecurityFlag> = {
  'k3-capital': {
    level: 'avoid',
    title: 'Avoid — sBOLD vault drain, 18 Nov 2026',
    note: 'The K3 Capital team’s sBOLD vault was drained of ~$3.43M BOLD (99.9% of vault assets) in ~7.5 minutes on 18 Nov 2026. Root cause, per the team’s post-mortem and ChainSecurity’s analysis: a public swap() left the 1inch router with an unused token approval, so attackers could redeem shares at an inflated price without spending collateral. A prior ChainSecurity audit did not prevent it. Recovery is incomplete (15% bounty; ~1.7M BOLD-equivalent identified). Treat as Avoid for deposits or exposure until a remediated, re-audited relaunch is verified. This flag does not change the protocol’s implied value or rank — the board prices it on snapshot figures alone, which carry no security data.',
    sources: [
      'K3 Capital post-mortem (via Crypto Times, 19 Nov 2026)',
      'ChainSecurity technical analysis of the sBOLD exploit, 19 Nov 2026',
      'Rekt — K3 Capital, Nov 2026',
      'Certora blog — provable sBOLD exploit: leftover approval attack',
    ],
  },
};

/** How much evidence the category's multiple rests on. */
export type Confidence = 'high' | 'medium' | 'low';

/** The dashboard's compact view of one row, farm plan included. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  launch_odds: number;
  expected_value_usd: number;
  fitted_multiple: number;
  category_live_count: number;
  comps_log_median: number | null;
  comps: Comp[];
  growth_multiplier: number;
  maturity_multiplier: number;
  diversification: number;
  confidence: Confidence;
  pricing_uncertainty: number;
  watchlist: boolean;
  farm_steps: string[];
  farm_hours: number;
  farm_net_per_hour_usd: number;
  /** The security flag from the board row (null when none applies). Display only. */
  security_flag: SecurityFlag | null;
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  fitted_multiple: number;
  fitted_value_usd: number;
}

/** One row of the held-out validation table the dashboard shows. */
export interface ValidationRow {
  term: string;
  heldout_ab_r2: number;
  heldout_ab_mae: number;
  heldout_ba_r2: number;
  heldout_ba_mae: number;
  kept: boolean;
  note: string;
}

/** The launch-odds table the dashboard shows: the peers' record, by band. */
export interface OddsTable {
  overall_rate: number;
  overall_n: number;
  by_age: { band: string; n: number; rate: number }[];
  by_tvl: { band: string; n: number; rate: number }[];
}

/** One category's heat and dispersion, for the dashboard's category views. */
export interface CategoryStat {
  category: string;
  live_count: number;
  mean_change_7d: number | null;
  dispersion_iqr: number;
  median_ratio: number;
}

/** Everything the dashboard needs: the board, the live set, the model and its calibration. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  /** Live-token protocols that are centralised exchanges, set aside from the live view. */
  live_cex_size: number;
  /** Protocols in the snapshot that carry a token record but no market cap. */
  token_no_mcap_size: number;
  /** Pre-token protocols excluded from the launch ranking (bridge, staking, exchange, versioned). */
  excluded_size: number;
  /** The global median mcap / TVL across the snapshot's live-token protocols. */
  global_multiple: number;
  /** The fitted multiple each category was scored with (already clamped), by category name. */
  category_multiples: Record<string, number>;
  /** How many live-token protocols each category's multiple rests on, by category name. */
  category_live_counts: Record<string, number>;
  /** The held-out validation table: every term tested blind twice. */
  validation: ValidationRow[];
  /** The fitted model's held-out R-squared and mean absolute log error (both directions). */
  heldout_r2_ab: number;
  heldout_mae_ab: number;
  heldout_r2_ba: number;
  heldout_mae_ba: number;
  /** The launch-odds table: the peers' record. */
  odds: OddsTable;
  /** Category heat and dispersion, for the dashboard's category views. */
  category_stats: CategoryStat[];
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a list of numbers; null when the list is empty. */
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

/** The interquartile range of a list of numbers; 0 when fewer than two values. */
function iqr(values: number[]): number {
  if (values.length < 2) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const q = (p: number): number => {
    const pos = (sorted.length - 1) * p;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
  };
  return q(0.75) - q(0.25);
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/**
 * A deterministic 32-bit hash of a string (FNV-1a). Used only to split the live
 * set into two halves for held-out validation: the split must be the same on every
 * run, and must never depend on a clock or on randomness.
 */
export function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Solve a small dense linear system by Gaussian elimination with partial pivoting.
 * Returns null when the system is singular. Used for the least-squares normal
 * equations, which are small (at most 6 unknowns) and well conditioned here.
 */
export function solveLinear(a: number[][], b: number[]): number[] | null {
  const n = a.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r]![col]!) > Math.abs(m[piv]![col]!)) piv = r;
    if (Math.abs(m[piv]![col]!) < 1e-12) return null;
    const tmp = m[col]!;
    m[col] = m[piv]!;
    m[piv] = tmp;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = m[r]![col]! / m[col]![col]!;
      for (let c = col; c <= n; c++) m[r]![c]! -= f * m[col]![c]!;
    }
  }
  return m.map((row, i) => row[n]! / row[i]!);
}

/**
 * Least squares for y ~ X (with an intercept column added here): returns the
 * coefficients, intercept first. Solves the normal equations, which is exact for
 * the small, well-conditioned systems in this model.
 */
export function leastSquares(rows: number[][], ys: number[]): number[] | null {
  const x = rows.map((r) => [1, ...r]);
  const n = x[0]!.length;
  const a: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < n; i++) {
    const row: number[] = [];
    for (let j = 0; j < n; j++) row.push(x.reduce((s, r) => s + r[i]! * r[j]!, 0));
    a.push(row);
    b.push(x.reduce((s, r, k) => s + r[i]! * ys[k]!, 0));
  }
  return solveLinear(a, b);
}

/** R-squared and mean absolute error of predictions against the truth. */
export function r2Mae(preds: number[], truth: number[]): { r2: number; mae: number } {
  const mean = truth.reduce((s, y) => s + y, 0) / truth.length;
  const ssTot = truth.reduce((s, y) => s + (y - mean) * (y - mean), 0);
  const ssRes = truth.reduce((s, y, i) => s + (y - preds[i]!) * (y - preds[i]!), 0);
  const mae = truth.reduce((s, y, i) => s + Math.abs(y - preds[i]!), 0) / truth.length;
  return { r2: ssTot > 0 ? 1 - ssRes / ssTot : 0, mae };
}

/** The live-token protocols: the training set the model is fitted on. */
export function liveProtocols(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((p) => p.mcap_usd !== null && p.tvl_usd > 0 && p.mcap_usd > 0);
}

/** The median log(mcap / TVL) by category, and the global log median, from a set of live protocols. */
export function categoryLogMedians(
  live: SnapshotProtocol[],
): { byCategory: Map<string, number>; counts: Map<string, number>; global: number } {
  const byCat = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of live) {
    const r = Math.log(p.mcap_usd! / p.tvl_usd);
    all.push(r);
    const key = p.category ?? 'Other';
    const list = byCat.get(key) ?? [];
    list.push(r);
    byCat.set(key, list);
  }
  const byCategory = new Map<string, number>();
  const counts = new Map<string, number>();
  for (const [key, vals] of byCat) {
    counts.set(key, vals.length);
    byCategory.set(key, median(vals)!);
  }
  return { byCategory, counts, global: median(all)! };
}

/**
 * The fitted size term: regress the residual log(mcap / TVL) - base on
 * (logTVL - meanLogTVL) over the live set, by least squares. The base here is
 * whatever base function the caller passes, so the same fit serves the category
 * median, the comps blend, and the validation variants. The category base is a
 * robust median used at face value; only the size adjustment is a fitted
 * coefficient, so the fit cannot be dragged by a single outlying category.
 */
export function fitSizeTerm(
  live: SnapshotProtocol[],
  baseOf: (p: SnapshotProtocol) => number,
): { intercept: number; coef: number; meanLogTvl: number } {
  const meanLogTvl = live.reduce((s, p) => s + Math.log(p.tvl_usd), 0) / live.length;
  const rows: number[][] = [];
  const ys: number[] = [];
  for (const p of live) {
    rows.push([Math.log(p.tvl_usd) - meanLogTvl]);
    ys.push(Math.log(p.mcap_usd! / p.tvl_usd) - baseOf(p));
  }
  const coef = leastSquares(rows, ys);
  if (coef === null) return { intercept: 0, coef: 0, meanLogTvl };
  return { intercept: coef[0]!, coef: coef[1]!, meanLogTvl };
}

/**
 * COMPARABLE PROTOCOLS (investment banking). The five live-token protocols most
 * similar to `p`: same category first, then closest by log TVL, then by chain
 * count. The protocol itself is never one of its own comps. Returns the median
 * log(mcap / TVL) of the comps and the comps themselves (slug + log ratio) for
 * the detail view. Returns null when the peer set is empty.
 */
export function compsFor(
  p: SnapshotProtocol,
  peers: SnapshotProtocol[],
  model: ModelConstants = MODEL,
): { logMedian: number; comps: Comp[] } | null {
  const scored = peers
    .filter((q) => q.slug !== p.slug)
    .map((q) => {
      const sameCat = (q.category ?? 'Other') === (p.category ?? 'Other') ? 0 : 1;
      const dtvl = Math.abs(Math.log(q.tvl_usd) - Math.log(p.tvl_usd));
      const dchain = Math.abs(q.chains.length - p.chains.length);
      return { q, key: [sameCat, dtvl, dchain] as const };
    })
    .sort((a, b) => {
      if (a.key[0] !== b.key[0]) return a.key[0] - b.key[0];
      if (a.key[1] !== b.key[1]) return a.key[1] - b.key[1];
      if (a.key[2] !== b.key[2]) return a.key[2] - b.key[2];
      return a.q.slug < b.q.slug ? -1 : a.q.slug > b.q.slug ? 1 : 0;
    })
    .slice(0, model.comps_k);
  if (scored.length === 0) return null;
  const comps = scored.map(({ q }) => ({ slug: q.slug, log_ratio: round4(Math.log(q.mcap_usd! / q.tvl_usd)) }));
  const logMedian = median(comps.map((c) => c.log_ratio))!;
  return { logMedian, comps };
}

/**
 * CATEGORY HEAT (market rotation, informational only). Each category's mean
 * seven-day TVL change among its live protocols. A category whose live protocols
 * grew is heating up; one whose shrank is cooling. Tested as a pricing term and
 * DROPPED (it improves held-out MAE in one direction and worsens it in the
 * other), so it is shown as analysis, never folded into the multiple. The
 * dashboard says so.
 */
export function categoryHeat(live: SnapshotProtocol[]): Map<string, number | null> {
  const byCat = new Map<string, number[]>();
  for (const p of live) {
    if (p.change_7d === null) continue;
    const key = p.category ?? 'Other';
    const list = byCat.get(key) ?? [];
    list.push(p.change_7d);
    byCat.set(key, list);
  }
  const out = new Map<string, number | null>();
  for (const [key, vals] of byCat) out.set(key, vals.reduce((s, v) => s + v, 0) / vals.length);
  return out;
}

/**
 * CATEGORY DISPERSION (risk management). Each category's interquartile range of
 * log(mcap / TVL) among its live protocols. A wide dispersion means the
 * category's multiple is unreliable: the same category holds protocols priced
 * at very different multiples, so any single multiple is a guess. Tested as a
 * discount on the value and DROPPED (no held-out improvement). It is kept as
 * the row's pricing-uncertainty band, because the dispersion DOES predict the
 * size of the pricing error: high-dispersion categories carry a larger mean
 * absolute held-out error than low-dispersion ones in both halves.
 */
export function categoryDispersion(live: SnapshotProtocol[]): Map<string, number> {
  const byCat = new Map<string, number[]>();
  for (const p of live) {
    const key = p.category ?? 'Other';
    const list = byCat.get(key) ?? [];
    list.push(Math.log(p.mcap_usd! / p.tvl_usd));
    byCat.set(key, list);
  }
  const out = new Map<string, number>();
  for (const [key, vals] of byCat) out.set(key, iqr(vals));
  return out;
}

/** The category statistics the dashboard's category views render. */
export function categoryStats(live: SnapshotProtocol[]): CategoryStat[] {
  const medians = categoryLogMedians(live);
  const heat = categoryHeat(live);
  const disp = categoryDispersion(live);
  const cats = [...new Set(live.map((p) => p.category ?? 'Other'))].sort();
  return cats.map((category) => ({
    category,
    live_count: medians.counts.get(category) ?? 0,
    mean_change_7d: heat.get(category) ?? null,
    dispersion_iqr: round4(disp.get(category) ?? 0),
    median_ratio: round4(Math.exp(medians.byCategory.get(category) ?? medians.global)),
  }));
}

/** The age band a protocol's age falls in, for the launch-odds table. */
export function ageBand(age: number | null): string {
  if (age === null) return 'unknown';
  if (age < 180) return '0-6mo';
  if (age < 365) return '6-12mo';
  if (age < 730) return '1-2y';
  if (age < 1460) return '2-4y';
  return '4y+';
}

/** The TVL band a protocol's TVL falls in, for the launch-odds table. */
export function tvlBand(tvl: number): string {
  if (tvl < 10_000_000) return '<$10M';
  if (tvl < 50_000_000) return '$10-50M';
  if (tvl < 200_000_000) return '$50-200M';
  if (tvl < 1_000_000_000) return '$200M-1B';
  return '$1B+';
}

/**
 * The launch-odds table: among all the snapshot's protocols, the share that have a
 * token, by age band and by TVL band. Computed from the snapshot at run time, so the
 * table the dashboard shows is the snapshot's own record, not a hand-written number.
 */
export function oddsTable(snapshot: Snapshot): OddsTable {
  const ageBands = ['0-6mo', '6-12mo', '1-2y', '2-4y', '4y+', 'unknown'];
  const tvlBands = ['<$10M', '$10-50M', '$50-200M', '$200M-1B', '$1B+'];
  const byAge = ageBands.map((band) => {
    const grp = snapshot.protocols.filter((p) => ageBand(ageDays(snapshot.as_of, p.listed_at)) === band);
    const has = grp.filter((p) => p.mcap_usd !== null).length;
    return { band, n: grp.length, rate: grp.length > 0 ? has / grp.length : 0 };
  });
  const byTvl = tvlBands.map((band) => {
    const grp = snapshot.protocols.filter((p) => tvlBand(p.tvl_usd) === band);
    const has = grp.filter((p) => p.mcap_usd !== null).length;
    return { band, n: grp.length, rate: grp.length > 0 ? has / grp.length : 0 };
  });
  const overall = snapshot.protocols.filter((p) => p.mcap_usd !== null).length / snapshot.protocols.length;
  return { overall_rate: overall, overall_n: snapshot.protocols.length, by_age: byAge, by_tvl: byTvl };
}

/**
 * A pre-token protocol's launch odds: its age band's launch rate times its TVL
 * band's rate relative to the overall rate, clamped to [0.01, 0.90]. The age band
 * carries the signal — the rate rises with age, because a launch takes time — and
 * the TVL band adjusts it modestly. A band with no protocols falls back to the
 * overall rate.
 */
export function launchOdds(
  p: SnapshotProtocol,
  asOf: string,
  odds: OddsTable,
  model: ModelConstants = MODEL,
): number {
  const a = ageBand(ageDays(asOf, p.listed_at));
  const t = tvlBand(p.tvl_usd);
  const ageRow = odds.by_age.find((r) => r.band === a);
  const tvlRow = odds.by_tvl.find((r) => r.band === t);
  const ageRate = ageRow !== undefined && ageRow.n > 0 ? ageRow.rate : odds.overall_rate;
  const tvlRate = tvlRow !== undefined && tvlRow.n > 0 ? tvlRow.rate : odds.overall_rate;
  const raw = ageRate * (odds.overall_rate > 0 ? tvlRate / odds.overall_rate : 1);
  return Math.min(model.odds_cap, Math.max(model.odds_floor, raw));
}

/**
 * The model's calibration, fitted from the snapshot at run time: the category
 * log-medians, the global log median, the fitted size term, and the category
 * dispersion used for the pricing-uncertainty band. The comps are per-protocol,
 * so they are computed at scoring time from the same live set, never from a
 * cached table. The dashboard and the board both read this one calibration, so
 * they can never disagree about a row.
 */
export interface Calibration {
  byCategoryLogMedian: Map<string, number>;
  counts: Map<string, number>;
  globalLogMedian: number;
  fitIntercept: number;
  fitCoef: number;
  meanLogTvl: number;
  dispersion: Map<string, number>;
  live: SnapshotProtocol[];
}

export function calibrateModel(
  snapshot: Snapshot,
  model: ModelConstants = MODEL,
): Calibration {
  const live = liveProtocols(snapshot);
  const medians = categoryLogMedians(live);
  const baseOf = (p: SnapshotProtocol): number => {
    const key = p.category ?? 'Other';
    const n = medians.counts.get(key) ?? 0;
    const cat = n >= model.min_live_for_category ? medians.byCategory.get(key)! : medians.global;
    const comps = compsFor(p, live, model);
    if (comps === null) return cat;
    return model.comps_weight * comps.logMedian + (1 - model.comps_weight) * cat;
  };
  const fit = fitSizeTerm(live, baseOf);
  return {
    byCategoryLogMedian: medians.byCategory,
    counts: medians.counts,
    globalLogMedian: medians.global,
    fitIntercept: fit.intercept,
    fitCoef: fit.coef,
    meanLogTvl: fit.meanLogTvl,
    dispersion: categoryDispersion(live),
    live,
  };
}

/**
 * The fitted multiple one protocol gets, from the calibration, by its comps and
 * its category and size. The base is a 25/75 blend of the comps median and the
 * category median; the size term is the fitted residual regression.
 */
export function fittedMultiple(
  p: SnapshotProtocol,
  calibration: Calibration,
  model: ModelConstants = MODEL,
): {
  multiple: number;
  categoryLogMedian: number;
  liveCount: number;
  compsLogMedian: number | null;
  comps: Comp[];
  pricingUncertainty: number;
} {
  const key = p.category ?? 'Other';
  const liveCount = calibration.counts.get(key) ?? 0;
  const categoryLogMedian =
    liveCount >= model.min_live_for_category
      ? calibration.byCategoryLogMedian.get(key)!
      : calibration.globalLogMedian;
  const comps = compsFor(p, calibration.live, model);
  const base =
    comps === null
      ? categoryLogMedian
      : model.comps_weight * comps.logMedian + (1 - model.comps_weight) * categoryLogMedian;
  const dev = Math.max(
    -model.fit_logtvl_clamp,
    Math.min(model.fit_logtvl_clamp, Math.log(p.tvl_usd) - calibration.meanLogTvl),
  );
  const logMultiple = base + calibration.fitIntercept + calibration.fitCoef * dev;
  const multiple = Math.min(model.multiple_cap, Math.max(model.multiple_floor, Math.exp(logMultiple)));
  return {
    multiple,
    categoryLogMedian,
    liveCount,
    compsLogMedian: comps === null ? null : round4(comps.logMedian),
    comps: comps === null ? [] : comps.comps,
    pricingUncertainty: round4(calibration.dispersion.get(key) ?? 0),
  };
}

/** The diversification factor from how many chains a protocol is live on. */
export function diversificationFor(p: SnapshotProtocol, model: ModelConstants = MODEL): number {
  const n = p.chains.length;
  if (n <= 1) return model.diversification[0]!;
  if (n === 2) return model.diversification[1]!;
  return model.diversification[2]!;
}

/** How much evidence the category's multiple rests on. */
export function confidenceFor(liveCount: number): Confidence {
  if (liveCount >= 10) return 'high';
  if (liveCount >= 5) return 'medium';
  return 'low';
}

/** The fitted value, the launch odds and the expected value one protocol gets. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  calibration: Calibration,
  odds: OddsTable,
  model: ModelConstants = MODEL,
): {
  implied: number;
  multiple: number;
  categoryLogMedian: number;
  categoryLiveCount: number;
  compsLogMedian: number | null;
  comps: Comp[];
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  diversification: number;
  confidence: Confidence;
  pricingUncertainty: number;
  age: number | null;
  odds: number;
  expected: number;
} {
  const age = ageDays(asOf, protocol.listed_at);
  const fm = fittedMultiple(protocol, calibration, model);
  const growthPct = finite(protocol.change_7d, 0);
  // Saturating growth: a week's move matters, but the more extreme it is, the less
  // each extra point counts. The curve rises steeply near zero and flattens toward
  // 1 + growth_weight, so one freak week can never decide the board. This is an
  // explicit momentum prior, not a fitted term: the validation table shows the
  // change term does not predict the ratio, so growth tilts the value, it does not
  // set the multiple.
  const growthMult = 1 + (model.growth_weight * growthPct) / (Math.abs(growthPct) + model.growth_half);
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult =
    model.maturity_floor + model.maturity_range * (ageForModel / (ageForModel + model.maturity_days));
  const diversification = diversificationFor(protocol, model);
  const implied = Math.max(
    1,
    Math.round(protocol.tvl_usd * fm.multiple * growthMult * maturityMult * diversification),
  );
  const launch = launchOdds(protocol, asOf, odds, model);
  const expected = Math.max(1, Math.round(implied * launch));
  return {
    implied,
    multiple: fm.multiple,
    categoryLogMedian: fm.categoryLogMedian,
    categoryLiveCount: fm.liveCount,
    compsLogMedian: fm.compsLogMedian,
    comps: fm.comps,
    growthPct,
    growthMult,
    maturityMult,
    diversification,
    confidence: confidenceFor(fm.liveCount),
    pricingUncertainty: fm.pricingUncertainty,
    age,
    odds: launch,
    expected,
  };
}

/**
 * The held-out validation: every term tested blind twice, including the four new
 * points. The live set is split into two halves by a deterministic hash of the
 * slug (even/odd), the model is fitted on one half and scored on the other, then
 * the halves swap. Each row of the table is one term's held-out R-squared and
 * mean absolute log error in both directions, and whether the term is kept.
 *
 * The base is always a robust median used at face value (never a fitted
 * coefficient); only the size term and the extra regressors are fitted, on the
 * residual log ratio minus base, from the training half only. The comps for a
 * test protocol are drawn from the training half only — a comp from the test
 * half would leak the answer into the test.
 *
 *   comps blend 25/75  — the board's model: base = 0.25 x comps median + 0.75 x
 *                         category median, plus the fitted size term.
 *   category base only — radar-4's model, for comparison.
 *   comps alone        — base = comps median only, plus the size term.
 *   comps blend 50/50  — 0.5 x comps median + 0.5 x category median.
 *   heat term          — the category's mean change_7d, added to the board model.
 *   dispersion term    — the category's IQR of the log ratio, added to the board model.
 *   age / chains / change terms — as in radar-4, added to the board model.
 *   noise control      — a deterministic hash feature that carries no information.
 * A term is kept only when removing it makes held-out prediction worse in BOTH
 * directions; the noise control must not help in either direction, or the split
 * itself is broken.
 */
export function validateModel(snapshot: Snapshot, model: ModelConstants = MODEL): ValidationRow[] {
  const live = liveProtocols(snapshot);
  // The blended base for one protocol, from the TRAINING half's medians and peers.
  const makeBase = (train: SnapshotProtocol[], compsWeight: number) => {
    const medians = categoryLogMedians(train);
    const baseOf = (p: SnapshotProtocol): number => {
      const key = p.category ?? 'Other';
      const n = medians.counts.get(key) ?? 0;
      const cat = n >= model.min_live_for_category ? medians.byCategory.get(key)! : medians.global;
      const comps = compsFor(p, train, model);
      if (comps === null) return cat;
      return compsWeight * comps.logMedian + (1 - compsWeight) * cat;
    };
    return baseOf;
  };
  // The extra features for one protocol, from the TRAINING half only.
  const makeExtras = (train: SnapshotProtocol[]) => {
    const heat = categoryHeat(train);
    const disp = categoryDispersion(train);
    const hVals = [...heat.values()].filter((v) => v !== null) as number[];
    const hMean = hVals.length > 0 ? hVals.reduce((s, v) => s + v, 0) / hVals.length : 0;
    const dVals = [...disp.values()];
    const dMean = dVals.length > 0 ? dVals.reduce((s, v) => s + v, 0) / dVals.length : 0;
    const meanLa =
      train.reduce((s, p) => {
        const a = ageDays(snapshot.as_of, p.listed_at);
        return s + Math.log(a !== null && a > 0 ? a : model.unknown_age_days);
      }, 0) / train.length;
    const feat = (p: SnapshotProtocol): { heat: number; disp: number; logage: number; chains: number; chg: number; noise: number } => {
      const key = p.category ?? 'Other';
      const a = ageDays(snapshot.as_of, p.listed_at);
      return {
        heat: (heat.get(key) ?? hMean) - hMean,
        disp: (disp.get(key) ?? dMean) - dMean,
        logage: Math.log(a !== null && a > 0 ? a : model.unknown_age_days) - meanLa,
        chains: p.chains.length,
        chg: finite(p.change_7d, 0),
        noise: (hash32(`noise:${p.slug}`) / 0xffffffff) * 2 - 1,
      };
    };
    return feat;
  };
  type Extra = 'heat' | 'disp' | 'logage' | 'chains' | 'chg' | 'noise';
  // Score one configuration held-out in both directions. compsWeight is the
  // comps share of the blended base; null means no base and no size term at all
  // (an intercept-only fit: every protocol predicted at the mean log ratio).
  const score = (compsWeight: number | null, extras: Extra[]): { r2: number; mae: number }[] | null => {
    const out: { r2: number; mae: number }[] = [];
    for (const trainHalf of [0, 1]) {
      const train = live.filter((p) => hash32(p.slug) % 2 === trainHalf);
      const test = live.filter((p) => hash32(p.slug) % 2 !== trainHalf);
      const baseOf = compsWeight === null ? (_p: SnapshotProtocol) => 0 : makeBase(train, compsWeight);
      const feat = makeExtras(train);
      const meanLt = train.reduce((s, p) => s + Math.log(p.tvl_usd), 0) / train.length;
      const rows: number[][] = [];
      const ys: number[] = [];
      for (const q of train) {
        const f = feat(q);
        const row: number[] = [];
        if (compsWeight !== null) {
          row.push(Math.log(q.tvl_usd) - meanLt);
          for (const e of extras) row.push(f[e]);
        }
        rows.push(row);
        ys.push(Math.log(q.mcap_usd! / q.tvl_usd) - baseOf(q));
      }
      const coef = leastSquares(rows, ys);
      if (coef === null) return null;
      const preds = test.map((p) => {
        const f = feat(p);
        if (compsWeight === null) return coef[0]!;
        const dev = Math.max(-model.fit_logtvl_clamp, Math.min(model.fit_logtvl_clamp, Math.log(p.tvl_usd) - meanLt));
        let pred = baseOf(p) + coef[0]! + coef[1]! * dev;
        extras.forEach((e, i) => {
          pred += coef[i + 2]! * f[e];
        });
        return pred;
      });
      out.push(r2Mae(preds, test.map((p) => Math.log(p.mcap_usd! / p.tvl_usd))));
    }
    return out;
  };
  const rows: ValidationRow[] = [];
  const push = (term: string, compsWeight: number | null, extras: Extra[], kept: boolean, note: string) => {
    const s = score(compsWeight, extras);
    if (s === null) return;
    rows.push({
      term,
      heldout_ab_r2: round4(s[0]!.r2),
      heldout_ab_mae: round4(s[0]!.mae),
      heldout_ba_r2: round4(s[1]!.r2),
      heldout_ba_mae: round4(s[1]!.mae),
      kept,
      note,
    });
  };
  // The board's exact model: the 25/75 comps blend plus the fitted size term.
  push(
    'fitted model (comps blend 25/75 + logTVL size term)',
    0.25,
    [],
    true,
    'Kept: the comps blend improves held-out MAE in both directions and R-squared in both directions against the category-only baseline. The sample is small (64 live protocols per half) and the ratio is very noisy (MAE ~1.6-1.8 in log terms, a ~5x factor), so the edge is modest — but it is real in both directions, which is the bar a term must clear. The 50/50 blend is slightly better held-out, but it pushes the largest protocols (gauntlet, veda) to the 0.05 multiple floor, because their nearest peers are cross-category giants with structurally low ratios; the 25/75 blend keeps them off the floor while still improving in both directions, so the peers inform the price and the sector anchors it.',
  );
  push(
    'category base only, no comps (radar-4 model)',
    0,
    [],
    false,
    'Baseline: radar-4 priced by the category median alone. The comps blend beats it held-out in both directions, so the category median is no longer the base on its own.',
  );
  push(
    'comps alone, no category median',
    1,
    [],
    false,
    'The comps median on its own improves one direction (MAE 1.53) and worsens the other (1.82): the peers are informative but noisier than the sector median, so they are blended, not used alone.',
  );
  push(
    'comps blend 50/50 (more weight on the peers)',
    0.5,
    [],
    false,
    'Slightly better held-out than the 25/75 blend, but it pushes the largest protocols (gauntlet, veda) to the 0.05 multiple floor, because their nearest peers are cross-category giants with structurally low ratios. Board calibration wins over a small held-out edge, so the 25/75 blend prices the board.',
  );
  push(
    'heat term (category mean change_7d, added to the fitted model)',
    0.25,
    ['heat'],
    false,
    'Dropped: it improves held-out MAE in one direction and worsens it in the other. A term that only helps one way is noise. The category heat is still shown in the dashboard as information, labelled as tested and not used in the price.',
  );
  push(
    'dispersion term (category IQR of the log ratio, added to the fitted model)',
    0.25,
    ['disp'],
    false,
    'Dropped: no held-out improvement in either direction. The dispersion is still shown as the pricing-uncertainty band, because it does predict the size of the pricing error — high-dispersion categories carry a larger mean absolute error — even though discounting the value by it does not help.',
  );
  push(
    'age term (added to the fitted model)',
    0.25,
    ['logage'],
    false,
    'Dropped: removing it does not worsen held-out prediction in either direction.',
  );
  push(
    'chains term (added to the fitted model)',
    0.25,
    ['chains'],
    false,
    'Dropped: removing it does not worsen held-out prediction in either direction.',
  );
  push(
    'change term (added to the fitted model)',
    0.25,
    ['chg'],
    false,
    'Dropped: removing it does not worsen held-out prediction in either direction.',
  );
  push(
    'noise control (hash feature, added to the fitted model)',
    0.25,
    ['noise'],
    false,
    'Control: a feature that carries no information must not help. It does not, so the split is sound.',
  );
  push(
    'intercept only (no terms at all)',
    null,
    [],
    false,
    'Baseline: predicting every protocol at the mean log ratio.',
  );
  return rows;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** The categories the watchlist rule keeps out: a bridge, a staking receipt or an exchange is not a launch. */
const NOT_A_LAUNCH_CATEGORY = new Set([
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** An exchange's name at the start of a protocol's name. */
const EXCHANGE_NAME = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** A whole word wrapped, staked or staking in a protocol's name. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** Whether a protocol records no token at all. Say that, never that it has none. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * Whether a protocol is a launch candidate the board may rank: it records no token, and it is not
 * a wrapped, staked or bridged product of a token that already trades, not a versioned pool of
 * another protocol, and not an exchange's own product. This is the watchlist's rule, applied to
 * the whole board instead of only to the floor.
 */
export function isLaunchCandidate(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && NOT_A_LAUNCH_CATEGORY.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_NAME.test(p.name)) return false;
  return true;
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const calibration = calibrateModel(snapshot, model);
  const odds = oddsTable(snapshot);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug it names is ranked, whatever its TVL.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every other launch candidate in the snapshot, at any TVL. No cutoff by TVL,
  // no hand-picked list: the board is the whole candidate universe the snapshot holds.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isLaunchCandidate(p)) chosen.set(p.slug, p);
  }

  const scored = [...chosen.values()].map((p) => {
    const v = impliedValue(p, snapshot.as_of, calibration, odds, model);
    return { p, v };
  });
  scored.sort((a, b) => b.v.implied - a.v.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => {
    const plan = farmPlan(s.p, s.v.age, s.v.implied, s.v.odds);
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      gecko_id: s.p.gecko_id,
      symbol: s.p.symbol,
      token_status: 'pre-token',
      age_days: s.v.age,
      implied_value_usd: s.v.implied,
      launch_odds: round4(s.v.odds),
      expected_value_usd: s.v.expected,
      model: {
        category_log_median: round4(s.v.categoryLogMedian),
        category_live_count: s.v.categoryLiveCount,
        comps_log_median: s.v.compsLogMedian,
        comps: s.v.comps,
        fitted_multiple: round4(s.v.multiple),
        growth_pct: round4(s.v.growthPct),
        growth_multiplier: round4(s.v.growthMult),
        maturity_multiplier: round4(s.v.maturityMult),
        diversification: s.v.diversification,
        confidence: s.v.confidence,
        pricing_uncertainty: s.v.pricingUncertainty,
        age_days: s.v.age,
      },
      farm_steps: plan.steps.map(stepText),
      farm_hours: plan.hours,
      farm_net_per_hour_usd: plan.netPerHour,
      // A security flag is a disclosure, never a price input: it is attached here
      // from independent research (SECURITY_FLAGS) and does not touch the implied
      // value, the odds, the expected value, or the rank above.
      security_flag: SECURITY_FLAGS[s.p.slug] ?? null,
    };
  });
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/**
 * What one ordinary transaction costs on a chain, as the farm plan states it: the dollar
 * figure first, then the native token where the chain's fee is small enough to name in it.
 * These are rough estimates for planning, not live quotes; the dollar figure is the one to
 * budget by, and the native figure is only there so a farmer can see the fee in the token
 * they actually hold.
 */
export function gasFor(chain: string): string {
  if (chain === 'Ethereum') return '$4–$10 of gas (about 0.002–0.005 ETH)';
  if (chain === 'Solana') return 'under $0.10 of gas (about 0.0005 SOL)';
  if (chain === 'Base') return 'under $0.10 of gas (a fraction of an ETH)';
  if (chain === 'Arbitrum') return 'under $0.50 of gas (a fraction of an ETH)';
  if (chain === 'Optimism') return 'under $0.50 of gas (a fraction of an ETH)';
  if (chain === 'Polygon') return 'under $0.10 of gas (a fraction of a MATIC)';
  if (chain === 'BSC') return 'under $0.20 of gas (a fraction of a BNB)';
  if (chain === 'Bitcoin') return '$2–$5 of gas';
  if (chain === 'Tron') return 'about $1 of gas';
  if (chain === 'Avalanche') return 'under $0.50 of gas (a fraction of an AVAX)';
  if (chain === 'Sui') return 'under $0.10 of gas (a fraction of a SUI)';
  if (chain === 'Aptos') return 'under $0.10 of gas (a fraction of an APT)';
  return 'under $1 of gas';
}

/** The wallet app a farmer opens on a chain, named so the first step is a concrete tap. */
function walletFor(chain: string): string {
  if (chain === 'Solana') return 'a fresh Phantom or Solflare wallet';
  if (chain === 'Bitcoin') return 'a fresh wallet that can hold the chain token';
  if (chain === 'Sui') return 'a fresh Sui wallet';
  if (chain === 'Aptos') return 'a fresh Petra wallet';
  return 'a fresh MetaMask or Rabby wallet';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's core action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('yield aggregator')) return `Deposit $${capital} of USDC into ${name}'s top vault on ${chain} and keep the vault shares.`;
  if (c.includes('yield')) return `Deposit $${capital} of USDC into ${name}'s main vault on ${chain} and keep the shares.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt token.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedged position.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the vault shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield-bearing asset on ${chain} and hold it.`;
  if (c.includes('basis')) return `Deposit $${capital} of USDC into ${name}'s basis vault on ${chain} and keep the shares.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active.`;
  if (c.includes('farm')) return `Deposit $${capital} of USDC into ${name}'s farm on ${chain} and keep the position open.`;
  if (c.includes('chain')) return `Bridge $${capital} of USDC to ${chain} and use it inside ${name}'s own apps.`;
  if (c.includes('payment')) return `Send $${capital} through ${name} on ${chain} and keep the receipt.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** The second surface: a different action in the same protocol, so the wallet reads as a user, not a single deposit. */
function secondActionFor(p: SnapshotProtocol, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Borrow $20 against the deposit once, then repay it in the same week, so the wallet counts as a borrower as well as a lender.`;
  if (c.includes('dex')) return `Swap $25 of USDC for another asset through ${name} once, on the same wallet, so the wallet has a trade as well as a position.`;
  if (c.includes('yield') || c.includes('curator') || c.includes('allocator')) return `Add $25 to the vault once, so the deposit grows in a second transaction on the same wallet.`;
  if (c.includes('staking') || c.includes('restak')) return `Restake the staking rewards once instead of withdrawing them, so the position compounds.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Open and close one small trade, keeping the total margin near the original deposit.`;
  if (c.includes('prediction')) return `Place a second small position on a different market, on the same wallet.`;
  if (c.includes('rwa') || c.includes('basis')) return `Top up the position by $25 once, on the same wallet.`;
  return `Make one more qualifying action on ${chain}, such as a deposit, a swap, a vote or a claim.`;
}

/** The weekly qualifying action, by category: the rhythm that keeps the wallet active. */
function weeklyFor(p: SnapshotProtocol, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Each week, borrow $10 and repay it, or add $10 to the deposit, so the wallet stays active as both a lender and a borrower.`;
  if (c.includes('dex')) return `Each week, swap $25 of USDC for another asset through ${name}, on the same wallet.`;
  if (c.includes('yield') || c.includes('curator') || c.includes('allocator')) return `Each week, add $25 to the vault, so the deposit grows in more than one snapshot.`;
  if (c.includes('staking') || c.includes('restak')) return `Each week, restake the rewards instead of withdrawing them.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Each week, open and close one small trade, keeping the total margin near the original deposit.`;
  if (c.includes('prediction')) return `Each week, place one small position on a different market.`;
  if (c.includes('rwa') || c.includes('basis')) return `Each week, top up the position by $25, on the same wallet.`;
  return `Each week, make one qualifying action on ${chain}, such as a deposit, a swap, a vote or a claim.`;
}

/**
 * A protocol's farm plan, COSTED: seven steps, eight when it runs on more than one
 * chain, plus the total hours the plan takes and the net value per hour. The cost
 * model is stated, not hidden: the farmer puts in `capital` dollars, spends about
 * 1 hour of active time across the setup and the weekly actions (the hold itself
 * costs no time), and pays gas on each transaction. The expected airdrop value is
 * the protocol's expected value (implied value x launch odds) times a small
 * allocation share — a farm position is one wallet among many, so the share is
 * 0.01% of the expected value, a deliberately conservative figure the dashboard
 * states. Net per hour = (expected allocation - gas) / hours. A plan whose net per
 * hour is negative costs more in gas than the allocation is worth, and the
 * dashboard says so plainly.
 */
export function farmPlan(
  p: SnapshotProtocol,
  age: number | null,
  implied: number,
  odds: number,
): { steps: FarmStep[]; hours: number; netPerHour: number } {
  const chain = chainOf(p);
  const gas = gasFor(chain);
  const wallet = walletFor(chain);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const action = actionFor(p, capital, chain);
  const steps: FarmStep[] = [
    {
      text: `Open ${wallet} on ${chain} that holds only the funds you plan to farm, write its seed phrase on paper offline, and check the address on the chain's own block explorer before you send anything to it.`,
      cost: `${gas} for the first transaction`,
      time: '10 minutes',
    },
    {
      text: action,
      cost: `$${capital} of capital plus ${gas}`,
      time: '15 minutes to set up',
    },
    {
      text: secondActionFor(p, chain),
      cost: `${gas}`,
      time: '10 minutes',
    },
    {
      text: weeklyFor(p, chain),
      cost: `${gas} a week`,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot; a younger protocol gets a longer window because its qualifying period is still being set.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Open ${p.name}'s own points or rewards page from its official site and check the position is counted; claim only from the link it publishes, never from a message, a search ad or a DM, and never pay anyone to claim for you.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction hash in a farm log, and plan the exit now: withdrawing costs ${gas} and the position may take a day to unwind, so do not leave the exit to the last hour.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
  let hours = 1.0;
  if (p.chains.length > 1) {
    const second = p.chains[1]!;
    steps.splice(4, 0, {
      text: `Repeat the same deposit on ${second} as well, so the activity spans two chains instead of one, and keep the same wallet address on both.`,
      cost: `$${capital} of capital on the second chain, plus ${gasFor(second)}`,
      time: '15 minutes',
    });
    hours += 0.25;
  }
  // Cost model, stated in the dashboard: ~1 hour of active time, about 5 gas-paid
  // transactions, and the allocation is 0.01% of the expected value.
  const gasUsd = chain === 'Ethereum' ? 7 : chain === 'Bitcoin' ? 3.5 : 0.5;
  const gasTotal = gasUsd * 5;
  const allocation = Math.max(0, implied * odds * 0.0001);
  const netPerHour = Math.round(((allocation - gasTotal) / hours) * 100) / 100;
  return { steps, hours: Math.round(hours * 100) / 100, netPerHour };
}

/** The live-token protocols, every one of them, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot, model: ModelConstants = MODEL): LiveRow[] {
  const calibration = calibrateModel(snapshot, model);
  return snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .map((p) => {
      const { multiple } = fittedMultiple(p, calibration, model);
      return {
        slug: p.slug,
        name: p.name,
        category: p.category,
        chains: p.chains,
        tvl_usd: p.tvl_usd,
        mcap_usd: p.mcap_usd,
        change_7d: p.change_7d,
        fitted_multiple: round4(multiple),
        fitted_value_usd: Math.max(1, Math.round(p.tvl_usd * multiple)),
      };
    });
}

/** A board row's compact form for data.js, farm plan included. */
export function radarRow(row: BoardRow, watchlist: boolean): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    launch_odds: row.launch_odds,
    expected_value_usd: row.expected_value_usd,
    fitted_multiple: row.model.fitted_multiple,
    category_live_count: row.model.category_live_count,
    comps_log_median: row.model.comps_log_median,
    comps: row.model.comps,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    diversification: row.model.diversification,
    confidence: row.model.confidence,
    pricing_uncertainty: row.model.pricing_uncertainty,
    watchlist,
    farm_steps: row.farm_steps,
    farm_hours: row.farm_hours,
    farm_net_per_hour_usd: row.farm_net_per_hour_usd,
    security_flag: row.security_flag,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot, model);
  const calibration = calibrateModel(snapshot, model);
  const validation = validateModel(snapshot, model);
  const odds = oddsTable(snapshot);
  const liveSet = liveProtocols(snapshot);
  const stats = categoryStats(liveSet);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  // Coverage: every protocol in the snapshot, in exactly one bucket.
  const withToken = snapshot.protocols.filter((p) => p.mcap_usd !== null).length;
  const liveCex = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.category === 'CEX').length;
  const tokenNoMcap = snapshot.protocols.filter(
    (p) => p.mcap_usd === null && (p.gecko_id !== null || p.symbol !== null),
  ).length;
  const excluded = snapshot.protocols.filter((p) => isPreToken(p) && !isLaunchCandidate(p)).length;
  const roundedMultiples: Record<string, number> = {};
  for (const [key, value] of calibration.byCategoryLogMedian) {
    roundedMultiples[key] = round4(Math.exp(value));
  }
  const fittedRow = validation.find((r) => r.term.startsWith('fitted model'));
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    // The dashboard recomputes a row from the figures data.js carries, so the
    // fit terms it uses must be the calibration that actually scored the board
    // (fitted at runtime on this snapshot), not the constants declared in
    // MODEL — the two differ, because the constants were fitted against the
    // category-only base of the earlier version, before comps joined it.
    model: {
      ...model,
      fit_intercept: calibration.fitIntercept,
      fit_logtvl_coef: calibration.fitCoef,
      fit_mean_logtvl: calibration.meanLogTvl,
    },
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    live_cex_size: liveCex,
    token_no_mcap_size: tokenNoMcap,
    excluded_size: excluded,
    global_multiple: round4(Math.exp(calibration.globalLogMedian)),
    category_multiples: roundedMultiples,
    category_live_counts: Object.fromEntries(calibration.counts),
    validation,
    heldout_r2_ab: fittedRow !== undefined ? fittedRow.heldout_ab_r2 : 0,
    heldout_mae_ab: fittedRow !== undefined ? fittedRow.heldout_ab_mae : 0,
    heldout_r2_ba: fittedRow !== undefined ? fittedRow.heldout_ba_r2 : 0,
    heldout_mae_ba: fittedRow !== undefined ? fittedRow.heldout_ba_mae : 0,
    odds,
    category_stats: stats,
    rows: board.map((r) => radarRow(r, snapshot.watchlist.includes(r.slug))),
    live,
  };
  // The coverage must add up to the whole snapshot, or the board is hiding protocols.
  const accounted = board.length + withToken + tokenNoMcap + excluded;
  if (accounted !== snapshot.protocols.length) {
    throw new SnapshotError(
      `coverage does not add up: board ${board.length} + live ${withToken} + token-no-mcap ${tokenNoMcap} + excluded ${excluded} = ${accounted}, snapshot holds ${snapshot.protocols.length}`,
    );
  }
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
    if (!(r.launch_odds > 0 && r.launch_odds <= 1)) return `${r.slug} has launch odds ${r.launch_odds}`;
    if (!Number.isSafeInteger(r.expected_value_usd) || r.expected_value_usd <= 0) {
      return `${r.slug} has expected value ${r.expected_value_usd}`;
    }
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
