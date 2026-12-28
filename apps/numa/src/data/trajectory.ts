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
  /** Snapshot bucket split, present when this point carries a real snapshot split or today's live split. */
  parts?: PointParts;
  /** Exact timestamp of a real saved wealth snapshot for `/day/[t]` drill-down; undefined for carried-forward days. */
  savedSnapshotAt?: number;
};

export type TrajectoryResult = {
  points: TrajectoryPoint[];
  /** Number of expense transactions in the range omitted because FX was unavailable. */
  unconvertedExpenses: number;
  /** Number of income transactions in the range omitted because FX was unavailable. */
  unconvertedIncome: number;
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

function localNoon(year: number, month: number, day: number): number {
  return new Date(year, month, day, 12, 0, 0, 0).getTime();
}

function startOfLocalDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
}

function endOfLocalDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
}

/** DST-safe local calendar day difference (`b - a` in whole days). */
function calendarDaysBetween(startMs: number, endMs: number): number {
  const a = new Date(startMs);
  const b = new Date(endMs);
  const utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.max(0, Math.round((utcB - utcA) / DAY));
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

type GridPoint = {
  t: number;
  cents: number;
  /** Direct snapshot parts when this point represents a saved snapshot or carried snapshot value. */
  parts?: PointParts;
  /** Exact saved snapshot timestamp ONLY when this day directly corresponds to a saved snapshot. */
  savedSnapshotAt?: number;
};

/**
 * Normalize raw chart points onto a DST-safe day-by-day grid for multi-day ranges (`1W`, `1M`,
 * `1Y`, `ALL`) without inventing history before the first real point or faking saved-day links.
 */
function normalizePoints(
  points: Point[],
  savedByDay: Map<string, Point>,
  range: Range,
  now: number,
  liveNetCents: number,
  liveParts: PointParts,
): GridPoint[] {
  if (!points.length) {
    return [
      { t: now - DAY, cents: liveNetCents, parts: liveParts },
      { t: now, cents: liveNetCents, parts: liveParts },
    ];
  }

  const sorted = [...points].sort((a, b) => a.t - b.t);
  if (range === '1D') {
    const out: GridPoint[] = sorted.map((p) => {
      const saved = savedByDay.get(dayKeyOf(p.t));
      const isExactSaved = saved !== undefined && saved.t === p.t;
      return {
        t: p.t,
        cents: p.cents,
        ...(p.parts ? { parts: p.parts } : {}),
        ...(isExactSaved && saved.parts ? { savedSnapshotAt: saved.t } : {}),
      };
    });
    out[out.length - 1] = { t: now, cents: liveNetCents, parts: liveParts };
    return out;
  }

  const firstPoint = sorted[0];
  const todayDate = new Date(now);
  const ty = todayDate.getFullYear();
  const tm = todayDate.getMonth();
  const td = todayDate.getDate();

  const daysAvailable = calendarDaysBetween(firstPoint.t, now);
  const rangeCap = range === '1W' ? 7 : range === '1M' ? 30 : range === '1Y' ? 365 : daysAvailable;
  // Never invent history before the first real point in the series.
  const spanDays = Math.min(rangeCap, daysAvailable);

  if (spanDays === 0) {
    return [
      { t: firstPoint.t < now ? firstPoint.t : now - DAY, cents: firstPoint.cents, ...(firstPoint.parts ? { parts: firstPoint.parts } : {}) },
      { t: now, cents: liveNetCents, parts: liveParts },
    ];
  }

  // For ALL spans over 400 days, sample cleanly while preserving every saved snapshot day, start day, and today.
  const step = spanDays > 400 ? Math.ceil(spanDays / 365) : 1;
  const offsets = new Set<number>([spanDays, 0]);
  for (let offset = spanDays; offset >= 0; offset -= step) offsets.add(offset);
  if (step > 1) {
    for (const p of sorted) {
      const off = calendarDaysBetween(p.t, now);
      if (off >= 0 && off <= spanDays) offsets.add(off);
    }
  }
  const orderedOffsets = [...offsets].sort((a, b) => b - a);

  const out: GridPoint[] = [];
  let cursor = 0;
  let last: Point = firstPoint;

  for (const offset of orderedOffsets) {
    const isToday = offset === 0;
    const noonMs = localNoon(ty, tm, td - offset);
    const dk = dayKeyOf(isToday ? now : noonMs);
    const cutoff = isToday ? now : endOfLocalDay(noonMs);

    while (cursor < sorted.length && sorted[cursor].t <= cutoff) {
      last = sorted[cursor];
      cursor++;
    }

    if (isToday) {
      out.push({ t: now, cents: liveNetCents, parts: liveParts });
      continue;
    }

    const savedOnDay = savedByDay.get(dk);
    if (savedOnDay && savedOnDay.parts) {
      // Exact saved snapshot on this calendar day: authoritative net worth, parts, and `/day/[t]` timestamp.
      out.push({
        t: savedOnDay.t,
        cents: savedOnDay.cents,
        parts: savedOnDay.parts,
        savedSnapshotAt: savedOnDay.t,
      });
      continue;
    }

    const sameDay = dayKeyOf(last.t) === dk;
    const pointT = sameDay ? last.t : noonMs;
    // Carry forward `parts` for math only when `last` itself is a snapshot with parts; NEVER set `savedSnapshotAt` on carried-forward days.
    out.push({
      t: pointT,
      cents: last.cents,
      ...(last.parts ? { parts: last.parts } : {}),
    });
  }

  return out;
}

export type BuildTrajectoryInput = {
  points: Point[];
  /** Full saved snapshot history so saved days use authoritative snapshot buckets and timestamps. */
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
}: BuildTrajectoryInput): TrajectoryResult {
  const liveParts = partsFromSummary(summary);
  const liveNetCents = points.length ? points[points.length - 1].cents : summary.netCents;

  // Map real saved snapshots by calendar day (latest snapshot on that day wins).
  // Built exclusively from `history` so clamped range-start points from `seriesFor` never fake a `/day/[t]` snapshot link.
  const savedByDay = new Map<string, Point>();
  for (const p of [...history].sort((a, b) => a.t - b.t)) {
    if (p.parts) savedByDay.set(dayKeyOf(p.t), p);
  }

  const grid = normalizePoints(points, savedByDay, range, now, liveNetCents, liveParts);

  const rangeStartMs = range === '1D' ? grid[0].t : startOfLocalDay(grid[0].t);
  const maxTxMs = now + CLOCK_SLACK;

  const validTxs: { occurredAt: number; dayKey: string; kind: 'income' | 'expense'; cents: number }[] = [];
  let unconvertedExpenses = 0;
  let unconvertedIncome = 0;

  for (const tx of transactions) {
    if (tx.occurredAt < rangeStartMs || tx.occurredAt > maxTxMs) continue;
    const cents = convertCents(Math.abs(tx.amountMinor), tx.currency, currency, fx);
    if (cents === null) {
      if (tx.kind === 'expense') unconvertedExpenses += 1;
      else unconvertedIncome += 1;
      continue;
    }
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

  const trajectoryPoints: TrajectoryPoint[] = grid.map((p, idx) => {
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

    // If `p.parts` is present (from a saved snapshot or today's live summary), compute directly from it.
    // Otherwise `p.cents` came from today-anchored market history (`denseSeries`), which includes `liveParts.hardCents`
    // and `liveParts.oweCents` — never subtract a different historical snapshot's hard assets from it.
    const liquidNetWorth = p.parts
      ? liquidNetWorthFromParts(p.parts)
      : p.cents - liveParts.hardCents;
    const liabilities = p.parts ? p.parts.oweCents : liveParts.oweCents;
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
      ...(p.parts ? { parts: p.parts } : {}),
      ...(p.savedSnapshotAt !== undefined ? { savedSnapshotAt: p.savedSnapshotAt } : {}),
    };
  });

  return {
    points: trajectoryPoints,
    unconvertedExpenses,
    unconvertedIncome,
  };
}
