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
    // Cannot turn off the sole active metric
    expect(toggleTrajectoryMetric(DEFAULT_TRAJECTORY_VISIBILITY, 'netWorth')).toEqual(DEFAULT_TRAJECTORY_VISIBILITY);

    // Turning on Liquid Net Worth allows turning Total Net Worth off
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

describe('buildTrajectory day-by-day series', () => {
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
    const points = [
      {
        t: NOW - 7 * DAY,
        cents: 125_000_00,
        parts: { liquidCents: 10_000_00, investedCents: 27_000_00, hardCents: 100_000_00, oweCents: 12_000_00 },
      },
      {
        t: NOW - 3 * DAY,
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

    const series = buildTrajectory({
      points,
      history: points,
      summary,
      transactions,
      currency: 'EUR',
      fx: null,
      range: '1W',
      now: NOW,
    });

    // 1W generates 8 day-by-day points (7 days ago through today)
    expect(series).toHaveLength(8);
    expect(series[0].netWorth).toBe(125_000_00);
    expect(series[0].liquidNetWorth).toBe(25_000_00); // 10k + 27k - 12k (excludes 100k hardAssets)
    expect(series[0].liabilities).toBe(12_000_00);
    expect(series[0].expenses).toBe(0);
    expect(series[0].income).toBe(0);

    // Day after e1 (6 days ago = index 1)
    expect(series[1].expenses).toBe(150_00);
    expect(series[1].dayExpenses).toBe(150_00);

    // Final point (today)
    const last = series[series.length - 1];
    expect(last.netWorth).toBe(132_000_00);
    expect(last.liquidNetWorth).toBe(32_000_00); // 12k + 30k - 10k (excludes 100k hardAssets)
    expect(last.liabilities).toBe(10_000_00);
    expect(last.expenses).toBe(400_00);
    expect(last.income).toBe(1_000_00);
  });

  it('excludes hardAssets from Liquid Net Worth even on market-interpolated points without parts', () => {
    const points = [
      { t: NOW - 2 * DAY, cents: 130_000_00 },
      { t: NOW - 1 * DAY, cents: 131_000_00 },
      { t: NOW, cents: summary.netCents },
    ];
    const series = buildTrajectory({
      points,
      summary,
      transactions: [],
      currency: 'EUR',
      fx: null,
      range: '1W',
      now: NOW,
    });

    for (const pt of series) {
      expect(pt.netWorth - pt.liquidNetWorth).toBe(100_000_00);
    }
  });
});
