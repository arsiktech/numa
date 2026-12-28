import type { CloudCategory, CloudTransaction } from '@/cloud/api';
import { buildExpenseCategories, formatPurchaseCard } from './expenseCategories';

const NOW = new Date(2026, 9, 11, 20, 40, 0).getTime();

const categories: CloudCategory[] = [
  { id: 'cat-living', name: 'Living', kind: 'expense' },
  { id: 'cat-business', name: 'Business', kind: 'expense' },
  { id: 'cat-income', name: 'Consulting', kind: 'income' },
];

const transactions: CloudTransaction[] = [
  {
    id: 'tx-1',
    occurredAt: new Date(2026, 9, 11, 10, 15).getTime(),
    description: 'Grocery run',
    categoryId: 'cat-living',
    kind: 'expense',
    amountMinor: 184_50,
    currency: 'EUR',
    accountId: 'acc-rev',
    notes: null,
    card: { issuer: 'Revolut', last4: '4821', merchant: 'Mercadona' },
  },
  {
    id: 'tx-2',
    occurredAt: new Date(2026, 9, 8, 9, 0).getTime(),
    description: 'Gym membership',
    categoryId: 'cat-living',
    kind: 'expense',
    amountMinor: 240_00,
    currency: 'EUR',
    accountId: null,
    notes: null,
    card: { issuer: 'Amex', last4: '1004', merchant: 'Equinox Club' },
  },
  {
    id: 'tx-3',
    occurredAt: new Date(2026, 9, 9, 14, 0).getTime(),
    description: 'Cloud Hosting',
    categoryId: 'cat-business',
    kind: 'expense',
    amountMinor: 540_00,
    currency: 'EUR',
    accountId: 'acc-card',
    notes: null,
  },
  {
    id: 'tx-4',
    occurredAt: new Date(2026, 9, 5, 12, 0).getTime(),
    description: 'Client retainer',
    categoryId: 'cat-income',
    kind: 'income',
    amountMinor: 5000_00,
    currency: 'EUR',
    accountId: null,
    notes: null,
  },
];

describe('buildExpenseCategories', () => {
  it('groups expense purchases by category sorted by total descending and excludes income', () => {
    const result = buildExpenseCategories({
      transactions,
      categories,
      accounts: [{ id: 'acc-card', name: 'Corporate Card' }],
      currency: 'EUR',
      fx: null,
      now: NOW,
    });

    expect(result.periodLabel).toBe('October');
    expect(result.totalCents).toBe(964_50);
    expect(result.unconvertedCount).toBe(0);
    expect(result.categories.map((c) => c.name)).toEqual(['Business', 'Living']);
    expect(result.categories[0].totalCents).toBe(540_00);
    expect(result.categories[0].hasUnconverted).toBe(false);
    expect(result.categories[0].purchases[0]).toMatchObject({
      merchant: 'Cloud Hosting',
      card: 'Corporate Card',
      amountCents: 540_00,
      dateLabel: '9 Oct',
    });

    expect(result.categories[1].totalCents).toBe(424_50);
    expect(result.categories[1].purchases.map((p) => p.merchant)).toEqual(['Mercadona', 'Equinox Club']);
    expect(result.categories[1].purchases[0].card).toBe('Revolut ••4821');
    expect(result.categories[1].purchases[1].card).toBe('Amex ••1004');
  });

  it('flags unconverted foreign-currency purchases when FX is missing and converts accurately when FX loads', () => {
    const usdPriorMonth: CloudTransaction = {
      id: 'tx-usd',
      occurredAt: new Date(2026, 8, 25, 12, 0).getTime(),
      description: 'US SaaS',
      categoryId: 'cat-business',
      kind: 'expense',
      amountMinor: 120_00,
      currency: 'USD',
      accountId: null,
      notes: null,
    };

    const missingFx = buildExpenseCategories({
      transactions: [usdPriorMonth],
      categories,
      currency: 'EUR',
      fx: null,
      now: NOW,
    });
    expect(missingFx.periodLabel).toBe('Last 30 days');
    expect(missingFx.unconvertedCount).toBe(1);
    expect(missingFx.categories[0].hasUnconverted).toBe(true);
    expect(missingFx.categories[0].purchases[0].amountCents).toBeNull();

    const withFx = buildExpenseCategories({
      transactions: [usdPriorMonth],
      categories,
      currency: 'EUR',
      fx: { usdPerEur: 1.2, asOf: '2026-10-11' },
      now: NOW,
    });
    expect(withFx.unconvertedCount).toBe(0);
    expect(withFx.totalCents).toBe(100_00);
    expect(withFx.categories[0].hasUnconverted).toBe(false);
    expect(withFx.categories[0].purchases[0].amountCents).toBe(100_00);
  });

  it('formats card labels from issuer+last4, account fallback, or Direct', () => {
    const accounts = new Map([['a1', 'Main Account']]);
    expect(formatPurchaseCard(transactions[0], accounts)).toBe('Revolut ••4821');
    expect(formatPurchaseCard({ ...transactions[2], accountId: 'a1' }, accounts)).toBe('Main Account');
    expect(formatPurchaseCard({ ...transactions[2], accountId: null }, accounts)).toBe('Direct');
  });
});
