import type { CloudTransaction } from '@/cloud/api';
import { summarize } from '@/domain/summary';
import type { Debt, Holding } from '@/domain/types';
import {
  buildTrajectory,
  DEFAULT_TRAJECTORY_VISIBILITY,
  liquidNetWorthFromParts,
  partsFromSummary,
  toggleTrajectoryMetric,
  TRAJECTORY_METRICS,
} from './trajectory';

const DAY = 86_400_000;
const NOW = new Date(2026, 9, 11, 20, 40, 0).getTime();

const tx = (
  id: string,
  kind: 'income' | 'expense',
  amountMinor: number,
  daysAgo: number,
  currency: 'EUR' | 'USD' = 'EUR',
): CloudTransaction => ({
  id,
  occurredAt: NOW - daysAgo * DAY,
  description: id,
  categoryId: null,
  kind,
  amountMinor,
  currency,
  accountId: null,
  notes: null,
});

describe('trajectory toggle defaults and labels', () => {
  it('turns Total Net Worth ON by default and keeps Earnings / Income and other secondary metrics OFF', () => {
    expect(DEFAULT_TRAJECTORY_VISIBILITY).toEqual({
      netWorth: true,
      liquidNetWorth: false,
      liabilities: false,
      expenses: false,
      income: false,
    });
  });

  it('always spells out Net Worth and never uses NW in metric labels', () => {
    const labels = TRAJECTORY_METRICS.map((m) => m.label);
    expect(labels).toContain('Total Net Worth');
    expect(labels).toContain('Liquid Net Worth');
    expect(labels).toContain('What I Owe');
    expect(labels).toContain('Expenses');
    expect(labels).toContain('Earnings / Income');
    for (const label of labels) {
      expect(label).not.toMatch(/\bNW\b/);
    }
  });

  it('toggles metrics on and off without allowing all metrics to be turned off at once', () => {
    expect(toggleTrajectoryMetric(DEFAULT_TRAJECTORY_VISIBILITY, 'netWorth')).toEqual(DEFAULT_TRAJECTORY_VISIBILITY);

    const both = toggleTrajectoryMetric(DEFAULT_TRAJECTORY_VISIBILITY, 'liquidNetWorth');
    expect(both.netWorth).toBe(true);
    expect(both.liquidNetWorth).toBe(true);

    const onlyLiquid = toggleTrajectoryMetric(both, 'netWorth');
    expect(onlyLiquid.netWorth).toBe(false);
    expect(onlyLiquid.liquidNetWorth).toBe(true);
  });
});

describe('Liquid Net Worth math (excludes hardAssets)', () => {
  it('computes liquid + invested - owed from saved snapshot parts and excludes hardAssets', () => {
    expect(
      liquidNetWorthFromParts({
        liquidCents: 10_000_00,
        investedCents: 25_000_00,
        hardCents: 150_000_00,
        oweCents: 8_000_00,
      }),
    ).toBe(27_000_00);
  });

  it('can go negative when owed exceeds liquid + invested despite large hardAssets', () => {
    expect(
      liquidNetWorthFromParts({
        liquidCents: 5_000_00,
        investedCents: 3_000_00,
        hardCents: 200_000_00,
        oweCents: 20_000_00,
      }),
    ).toBe(-12_000_00);
  });

  it('derives snapshot buckets from live Summary excluding property, business, and things', () => {
    const asOf = '2026-10-11T00:00:00Z';
    const holdings: Holding[] = [
      { id: 'c', name: 'Bank', category: 'cash', valuation: { kind: 'live', valueCents: 10_000_00, asOf }, liquidity: { kind: 'cash' } },
      { id: 's', name: 'ETF', category: 'stocks', valuation: { kind: 'live', valueCents: 20_000_00, asOf }, liquidity: { kind: 'liquid' } },
      { id: 'k', name: 'BTC', category: 'crypto', valuation: { kind: 'live', valueCents: 5_000_00, asOf }, liquidity: { kind: 'liquid' } },
      { id: 'p', name: 'Flat', category: 'property', valuation: { kind: 'manual', valueCents: 120_000_00, asOf, remindAfterDays: 180 }, liquidity: { kind: 'illiquid' } },
      { id: 'b', name: 'Studio', category: 'business', valuation: { kind: 'manual', valueCents: 30_000_00, asOf, remindAfterDays: 90 }, liquidity: { kind: 'illiquid' } },
      { id: 't', name: 'Car', category: 'things', valuation: { kind: 'manual', valueCents: 15_000_00, asOf, remindAfterDays: 180 }, liquidity: { kind: 'illiquid' } },
    ];
    const debts: Debt[] = [{ id: 'd', name: 'Loan', balanceCents: 12_000_00 }];
    const summary = summarize(holdings, debts, new Date(NOW));
    const parts = partsFromSummary(summary);

    expect(parts).toEqual({
      liquidCents: 10_000_00,
      investedCents: 25_000_00,
      hardCents: 165_000_00,
      oweCents: 12_000_00,
    });
    expect(summary.netCents).toBe(188_000_00);
    expect(liquidNetWorthFromParts(parts)).toBe(23_000_00);
    expect(summary.netCents - parts.hardCents).toBe(liquidNetWorthFromParts(parts));
  });
});

describe('buildTrajectory day-by-day series and edge cases', () => {
  const asOf = '2026-10-11T00:00:00Z';
  const summary = summarize(
    [
      { id: 'c', name: 'Bank', category: 'cash', valuation: { kind: 'live', valueCents: 12_000_00, asOf }, liquidity: { kind: 'cash' } },
      { id: 's', name: 'ETF', category: 'stocks', valuation: { kind: 'live', valueCents: 30_000_00, asOf }, liquidity: { kind: 'liquid' } },
      { id: 'p', name: 'Flat', category: 'property', valuation: { kind: 'manual', valueCents: 100_000_00, asOf, remindAfterDays: 180 }, liquidity: { kind: 'illiquid' } },
    ],
    [{ id: 'd', name: 'Loan', balanceCents: 10_000_00 }],
    new Date(NOW),
  );

  it('builds a daily 1W trajectory matching saved snapshot parts and cumulative expenses/income', () => {
    const snap7 = NOW - 7 * DAY;
    const snap3 = NOW - 3 * DAY;
    const points = [
      {
        t: snap7,
        cents: 125_000_00,
        parts: { liquidCents: 10_000_00, investedCents: 27_000_00, hardCents: 100_000_00, oweCents: 12_000_00 },
      },
      {
        t: snap3,
        cents: 128_000_00,
        parts: { liquidCents: 11_000_00, investedCents: 28_000_00, hardCents: 100_000_00, oweCents: 11_000_00 },
      },
      { t: NOW, cents: summary.netCents },
    ];
    const transactions = [
      tx('e1', 'expense', 150_00, 6),
      tx('e2', 'expense', 250_00, 2),
      tx('i1', 'income', 1_000_00, 4),
    ];

    const { points: series, unconvertedExpenses, unconvertedIncome } = buildTrajectory({
      points,
      history: points,
      summary,
      transactions,
      currency: 'EUR',
      fx: null,
      range: '1W',
      now: NOW,
    });

    expect(unconvertedExpenses).toBe(0);
    expect(unconvertedIncome).toBe(0);
    expect(series).toHaveLength(8);
    expect(series[0].netWorth).toBe(125_000_00);
    expect(series[0].liquidNetWorth).toBe(25_000_00);
    expect(series[0].liabilities).toBe(12_000_00);
    expect(series[0].savedSnapshotAt).toBe(snap7);
    // Carried-forward days never claim a saved snapshot link for /day/[t]
    expect(series[1].savedSnapshotAt).toBeUndefined();
    expect(series[4].savedSnapshotAt).toBe(snap3);

    expect(series[1].expenses).toBe(150_00);
    expect(series[1].dayExpenses).toBe(150_00);

    const last = series[series.length - 1];
    expect(last.netWorth).toBe(132_000_00);
    expect(last.liquidNetWorth).toBe(32_000_00);
    expect(last.liabilities).toBe(10_000_00);
    expect(last.expenses).toBe(400_00);
    expect(last.income).toBe(1_000_00);
  });

  it('never invents history before the first real point on 1M', () => {
    const snap3 = NOW - 3 * DAY;
    const snap1 = NOW - 1 * DAY;
    const points = [
      { t: snap3, cents: 128_000_00, parts: { liquidCents: 11_000_00, investedCents: 28_000_00, hardCents: 100_000_00, oweCents: 11_000_00 } },
      { t: snap1, cents: 130_000_00, parts: { liquidCents: 12_000_00, investedCents: 29_000_00, hardCents: 100_000_00, oweCents: 11_000_00 } },
      { t: NOW, cents: summary.netCents },
    ];
    const { points: series } = buildTrajectory({
      points,
      history: points,
      summary,
      transactions: [],
      currency: 'EUR',
      fx: null,
      range: '1M',
      now: NOW,
    });
    // Only 4 calendar days (3 days ago through today), never 31 invented September days
    expect(series).toHaveLength(4);
    expect(series[0].savedSnapshotAt).toBe(snap3);
    expect(series[1].savedSnapshotAt).toBeUndefined();
    expect(series[2].savedSnapshotAt).toBe(snap1);
  });

  it('uses authoritative saved snapshot buckets on saved days and live hardAssets on market-interpolated days', () => {
    // Saved day had €100 liquid, €200 owed, €0 hard -> Liquid Net Worth = -€100.
    // Market-interpolated day between saved day and today is anchored to today's holdings (€100k hardAssets).
    const snap5 = NOW - 5 * DAY;
    const savedHistory = [
      { t: snap5, cents: -100_00, parts: { liquidCents: 100_00, investedCents: 0, hardCents: 0, oweCents: 200_00 } },
    ];
    const densePoints = [
      { t: NOW - 5 * DAY, cents: 130_000_00 },
      { t: NOW - 2 * DAY, cents: 131_000_00 },
      { t: NOW, cents: summary.netCents },
    ];
    const { points: series } = buildTrajectory({
      points: densePoints,
      history: savedHistory,
      summary,
      transactions: [],
      currency: 'EUR',
      fx: null,
      range: '1W',
      now: NOW,
    });

    // Saved snapshot day uses the authoritative saved snapshot (-€100 Liquid Net Worth, €200 owed)
    expect(series[0].netWorth).toBe(-100_00);
    expect(series[0].liquidNetWorth).toBe(-100_00);
    expect(series[0].liabilities).toBe(200_00);
    expect(series[0].savedSnapshotAt).toBe(snap5);

    // Market-derived point (2 days ago, no saved snapshot on that day) subtracts live hardAssets (€100k), NOT saved day's €0 hardAssets
    const dayMinus2 = series[series.length - 3];
    expect(dayMinus2.netWorth).toBe(131_000_00);
    expect(dayMinus2.liquidNetWorth).toBe(31_000_00);
    expect(dayMinus2.liabilities).toBe(10_000_00);
  });

  it('produces unique consecutive calendar day keys across DST transitions and fills sparse 1Y ranges', () => {
    // March 31, 2026 spans Europe/Atlantic spring DST transition (March 29)
    const dstNow = new Date(2026, 2, 31, 18, 0, 0).getTime();
    const start = new Date(2026, 2, 20, 12, 0, 0).getTime();
    const { points: series } = buildTrajectory({
      points: [{ t: start, cents: 100_000_00 }, { t: dstNow, cents: summary.netCents }],
      summary,
      transactions: [],
      currency: 'EUR',
      fx: null,
      range: '1M',
      now: dstNow,
    });
    const keys = series.map((p) => p.dayKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain('2026-03-24');
    expect(keys).toContain('2026-03-29');
    expect(keys[0]).toBe('2026-03-20');
    expect(keys[keys.length - 1]).toBe('2026-03-31');

    // Sparse 1Y snapshots fill daily points between first snapshot and today and accumulate older transactions
    const { points: yearSeries } = buildTrajectory({
      points: [{ t: NOW - 120 * DAY, cents: 110_000_00 }, { t: NOW, cents: summary.netCents }],
      summary,
      transactions: [tx('old-exp', 'expense', 90_00, 90), tx('new-exp', 'expense', 10_00, 5), tx('old-inc', 'income', 500_00, 80)],
      currency: 'EUR',
      fx: null,
      range: '1Y',
      now: NOW,
    });
    expect(yearSeries).toHaveLength(121);
    expect(yearSeries[yearSeries.length - 1].expenses).toBe(100_00);
    expect(yearSeries[yearSeries.length - 1].income).toBe(500_00);
  });

  it('tracks unconverted foreign-currency transactions instead of silently treating them as zero', () => {
    const usdTx = tx('usd-exp', 'expense', 120_00, 3, 'USD');
    const withoutFx = buildTrajectory({
      points: [{ t: NOW - 5 * DAY, cents: 130_000_00 }, { t: NOW, cents: summary.netCents }],
      summary,
      transactions: [usdTx],
      currency: 'EUR',
      fx: null,
      range: '1W',
      now: NOW,
    });
    expect(withoutFx.unconvertedExpenses).toBe(1);

    const withFx = buildTrajectory({
      points: [{ t: NOW - 5 * DAY, cents: 130_000_00 }, { t: NOW, cents: summary.netCents }],
      summary,
      transactions: [usdTx],
      currency: 'EUR',
      fx: { usdPerEur: 1.2, asOf: '2026-10-11' },
      range: '1W',
      now: NOW,
    });
    expect(withFx.unconvertedExpenses).toBe(0);
    expect(withFx.points[withFx.points.length - 1].expenses).toBe(100_00);
  });
});
