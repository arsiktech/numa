import type { CloudTransaction } from '@/cloud/api';
import { convertCents, type FxRate } from '@/data/fx';
import type { Point, PointParts, Range } from '@/data/series';
import type { Summary } from '@/domain/summary';
import type { Currency } from '@/domain/types';

export type TrajectoryMetricId =
  | 'netWorth'
  | 'liquidNetWorth'
  | 'liabilities'
  | 'expenses'
  | 'income';

export type TrajectoryVisibility = Record<TrajectoryMetricId, boolean>;

export const DEFAULT_TRAJECTORY_VISIBILITY: TrajectoryVisibility = {
  netWorth: true,
  liquidNetWorth: false,
  liabilities: false,
  expenses: false,
  income: false,
};

export type TrajectoryMetricMeta = {
  id: TrajectoryMetricId;
  label: string;
  group: 'balance' | 'flow';
  defaultOn: boolean;
};

export const TRAJECTORY_METRICS: readonly TrajectoryMetricMeta[] = [
  { id: 'netWorth', label: 'Total Net Worth', group: 'balance', defaultOn: true },
  { id: 'liquidNetWorth', label: 'Liquid Net Worth', group: 'balance', defaultOn: false },
  { id: 'liabilities', label: 'What I Owe', group: 'balance', defaultOn: false },
  { id: 'expenses', label: 'Expenses', group: 'flow', defaultOn: false },
  { id: 'income', label: 'Earnings / Income', group: 'flow', defaultOn: false },
];

export type TrajectoryPoint = {
  t: number;
  dayKey: string;
  netWorth: number;
  liquidNetWorth: number;
  liabilities: number;
  /** Cumulative expenses in cents across the displayed range up to this point. */
  expenses: number;
  /** Cumulative earnings / income in cents across the displayed range up to this point. */
  income: number;
  /** Single-day expenses on this point's calendar day. */
  dayExpenses: number;
  /** Single-day earnings / income on this point's calendar day. */
  dayIncome: number;
  parts?: PointParts;
};

const DAY = 86_400_000;
const CLOCK_SLACK = 3_600_000;

export function dayKeyOf(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function startOfLocalDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
}

function endOfLocalDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
}

/**
 * Toggle one trajectory metric while keeping at least one line visible so the chart is never blank.
 */
export function toggleTrajectoryMetric(
  current: TrajectoryVisibility,
  id: TrajectoryMetricId,
): TrajectoryVisibility {
  const next: TrajectoryVisibility = { ...current, [id]: !current[id] };
  if (!Object.values(next).some(Boolean)) return current;
  return next;
}

/**
 * Liquid Net Worth = liquid + invested − owed.
 * Explicitly excludes the hardAssets bucket, matching saved wealth snapshots.
 */
export function liquidNetWorthFromParts(parts: PointParts): number {
  return parts.liquidCents + parts.investedCents - parts.oweCents;
}

/**
 * Convert today's live Summary into snapshot-compatible buckets:
 * - liquid: cash
 * - invested: crypto + stocks
 * - hardAssets: business + property + things (excluded from Liquid Net Worth)
 * - owed: oweCents
 */
export function partsFromSummary(summary: Summary): PointParts {
  let liquidCents = 0;
  let investedCents = 0;
  let hardCents = 0;
  for (const cat of summary.categories) {
    if (cat.category === 'cash') liquidCents += cat.cents;
    else if (cat.category === 'crypto' || cat.category === 'stocks') investedCents += cat.cents;
    else hardCents += cat.cents;
  }
  return { liquidCents, investedCents, hardCents, oweCents: summary.oweCents };
}

function nearestPartsAt(t: number, withParts: Point[], fallback: PointParts): PointParts {
  if (!withParts.length) return fallback;
  let chosen: PointParts | null = null;
  for (const p of withParts) {
    if (p.t <= t && p.parts) chosen = p.parts;
    else if (p.t > t) break;
  }
  return chosen ?? withParts[0].parts ?? fallback;
}

/**
 * Normalize raw chart points onto a day-by-day grid for multi-day ranges (`1W`, `1M`, `1Y`, `ALL`)
 * while preserving intraday points on `1D`.
 */
function normalizePoints(points: Point[], range: Range, now: number, liveNetCents: number, liveParts: PointParts): Point[] {
  if (!points.length) {
    return [
      { t: now - DAY, cents: liveNetCents, parts: liveParts },
      { t: now, cents: liveNetCents, parts: liveParts },
    ];
  }
  const sorted = [...points].sort((a, b) => a.t - b.t);
  if (range === '1D') {
    const out = sorted.map((p) => ({ ...p }));
    out[out.length - 1] = { ...out[out.length - 1], t: now, cents: liveNetCents, parts: liveParts };
    return out;
  }

  if (range === '1W' || range === '1M') {
    const totalDays = range === '1W' ? 7 : 30;
    const todayStart = startOfLocalDay(now);
    const out: Point[] = [];
    let cursor = 0;
    let last: Point = sorted[0];
    for (let offset = totalDays; offset >= 0; offset--) {
      const dayMs = todayStart - offset * DAY;
      const isToday = offset === 0;
      const cutoff = isToday ? now : endOfLocalDay(dayMs);
      while (cursor < sorted.length && sorted[cursor].t <= cutoff) {
        last = sorted[cursor];
        cursor++;
      }
      if (isToday) {
        out.push({ t: now, cents: liveNetCents, parts: liveParts });
      } else {
        // Place each historical day at noon local time unless the snapshot itself falls on that day.
        const sameDay = dayKeyOf(last.t) === dayKeyOf(dayMs);
        const pointT = sameDay ? last.t : dayMs + 12 * 3_600_000;
        out.push({ t: pointT, cents: last.cents, ...(last.parts ? { parts: last.parts } : {}) });
      }
    }
    return out;
  }

  // For 1Y and ALL, keep one point per local calendar day (latest on each day), ending live today.
  const byDay = new Map<string, Point>();
  for (const p of sorted) {
    byDay.set(dayKeyOf(p.t), p);
  }
  byDay.set(dayKeyOf(now), { t: now, cents: liveNetCents, parts: liveParts });
  const out = [...byDay.values()].sort((a, b) => a.t - b.t);
  if (out.length < 2) {
    return [{ ...out[0], t: out[0].t - DAY }, out[0]];
  }
  return out;
}

export type BuildTrajectoryInput = {
  points: Point[];
  /** Optional full saved snapshot history so day-by-day points without inline parts can still carry bucket splits. */
  history?: Point[];
  summary: Summary;
  transactions: CloudTransaction[];
  currency: Currency;
  fx: FxRate | null;
  range: Range;
  now: number;
};

/**
 * Build the day-by-day multi-line trajectory across all 5 Home metrics:
 * Total Net Worth, Liquid Net Worth, What I Owe, Expenses, and Earnings / Income.
 */
export function buildTrajectory({
  points,
  history = [],
  summary,
  transactions,
  currency,
  fx,
  range,
  now,
}: BuildTrajectoryInput): TrajectoryPoint[] {
  const liveParts = partsFromSummary(summary);
  const liveNetCents = points.length ? points[points.length - 1].cents : summary.netCents;
  const grid = normalizePoints(points, range, now, liveNetCents, liveParts);

  const partSources = [...history, ...points]
    .filter((p): p is Point & { parts: PointParts } => Boolean(p.parts))
    .sort((a, b) => a.t - b.t);

  const rangeStartMs = range === '1D' ? grid[0].t : startOfLocalDay(grid[0].t);
  const maxTxMs = now + CLOCK_SLACK;

  const validTxs: { occurredAt: number; dayKey: string; kind: 'income' | 'expense'; cents: number }[] = [];
  for (const tx of transactions) {
    if (tx.occurredAt < rangeStartMs || tx.occurredAt > maxTxMs) continue;
    const cents = convertCents(Math.abs(tx.amountMinor), tx.currency, currency, fx);
    if (cents === null) continue;
    validTxs.push({ occurredAt: tx.occurredAt, dayKey: dayKeyOf(tx.occurredAt), kind: tx.kind, cents });
  }
  validTxs.sort((a, b) => a.occurredAt - b.occurredAt);

  const dayTotals = new Map<string, { expenses: number; income: number }>();
  for (const tx of validTxs) {
    const cur = dayTotals.get(tx.dayKey) ?? { expenses: 0, income: 0 };
    if (tx.kind === 'expense') cur.expenses += tx.cents;
    else cur.income += tx.cents;
    dayTotals.set(tx.dayKey, cur);
  }

  let txCursor = 0;
  let cumExpenses = 0;
  let cumIncome = 0;

  return grid.map((p, idx) => {
    const dk = dayKeyOf(p.t);
    const cutoff = range === '1D'
      ? (idx === grid.length - 1 ? maxTxMs : p.t)
      : (idx === grid.length - 1 ? maxTxMs : endOfLocalDay(p.t));

    while (txCursor < validTxs.length && validTxs[txCursor].occurredAt <= cutoff) {
      const tx = validTxs[txCursor];
      if (tx.kind === 'expense') cumExpenses += tx.cents;
      else cumIncome += tx.cents;
      txCursor++;
    }

    const parts = p.parts;
    const refParts = parts ?? nearestPartsAt(p.t, partSources, liveParts);
    const liquidNetWorth = parts
      ? liquidNetWorthFromParts(parts)
      : p.cents - refParts.hardCents;
    const liabilities = refParts.oweCents;
    const dayFlow = dayTotals.get(dk);

    return {
      t: p.t,
      dayKey: dk,
      netWorth: p.cents,
      liquidNetWorth,
      liabilities,
      expenses: cumExpenses,
      income: cumIncome,
      dayExpenses: dayFlow?.expenses ?? 0,
      dayIncome: dayFlow?.income ?? 0,
      ...(parts ? { parts } : {}),
    };
  });
}
