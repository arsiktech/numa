import type { CloudTransaction } from '@/cloud/api';
import { summarizeFlow } from '@/domain/flow';
import { monthCalendar } from './calendar';
import { monthCashback } from './card';
import { availableMonths, monthReport } from './month';
import { layoutSankey } from './sankey';

const now = new Date(2026, 9, 20, 10);
const month = { year: 2026, month: 9 };
const row = (id: string, day: number, amountMinor: number, extra: Partial<CloudTransaction> = {}): CloudTransaction => ({
  id, description: id, kind: 'expense', amountMinor, currency: 'EUR', occurredAt: new Date(2026, 9, day).getTime(),
  accountId: null, categoryId: null, notes: null, ...extra,
});

it('uses one newest-first local month for the verdict, calendar, list and cashback', () => {
  const { transactions, flow, missing } = monthReport({ categories: [], transactions: [
    row('paid', 1, 10002, { kind: 'income' }), row('last month', 0, 10),
    row('later', 21, 1000, { card: { issuer: 'Demo', cashback: { currency: 'EUR', amount: 1 } } }),
    row('spent', 7, 10001), row('foreign', 8, 700, { currency: 'USD' }),
  ] }, month, 'EUR', null, now);
  expect(transactions.map(t => t.id)).toEqual(['foreign', 'spent', 'paid']);
  expect(summarizeFlow(flow).keptCents).toBe(1);
  expect(missing).toEqual({ income: 0, expense: 1 });
  expect(flow.unconverted).toEqual(['foreign']);
  expect(monthCashback(transactions, 'EUR', null)).toBeNull();
  const cal = monthCalendar(transactions, month, 'EUR', null, now.getTime());
  expect(cal.days[7].unknown).toBe(1);
  expect(cal.days[20].txIds).toEqual([]);
});

it('keeps the current month selectable if the oldest record is in the future', () => {
  expect(availableMonths([], now, new Date(2027, 0, 1).getTime())).toEqual([month]);
});

it('keeps a long tail of one-cent streams inside the chart without magnifying them', () => {
  const expenses = Array.from({ length: 100 }, (_, i) => ({ id: String(i), label: String(i), cents: i ? 1 : 10000 }));
  const chart = layoutSankey([], expenses, 300, 240);
  expect(chart.right[0].y).toBeGreaterThanOrEqual(-0.001);
  const last = chart.right.at(-1)!;
  expect(last.y + last.h).toBeLessThanOrEqual(240.001);
  expect(chart.right[0].h / last.h).toBeCloseTo(10000);
});
