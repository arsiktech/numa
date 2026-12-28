import type { CloudCategory, CloudTransaction } from '@/cloud/api';
import { convertCents, type FxRate } from '@/data/fx';
import { shortDay } from '@/domain/freshness';
import type { Currency } from '@/domain/types';
import { monthName, monthOf, transactionsIn } from '@/flow/month';

export type ExpensePurchase = {
  id: string;
  occurredAt: number;
  dateLabel: string;
  merchant: string;
  card: string;
  amountCents: number | null;
};

export type ExpenseCategoryGroup = {
  id: string;
  name: string;
  totalCents: number;
  /** True when at least one purchase in this category could not be converted to the portfolio currency. */
  hasUnconverted: boolean;
  share: number;
  purchases: ExpensePurchase[];
};

export type ExpenseBreakdown = {
  periodLabel: string;
  totalCents: number;
  /** Number of purchases omitted from currency totals because today's exchange rate is unavailable. */
  unconvertedCount: number;
  categories: ExpenseCategoryGroup[];
};

const DAY = 86_400_000;
const CLOCK_SLACK = 3_600_000;

export function formatPurchaseCard(tx: CloudTransaction, accountNames: ReadonlyMap<string, string>): string {
  const card = tx.card;
  if (card?.issuer && card?.last4) return `${card.issuer} ••${card.last4}`;
  if (card?.issuer) return card.issuer;
  if (card?.last4) return `Card ••${card.last4}`;
  if (tx.accountId) {
    const account = accountNames.get(tx.accountId);
    if (account) return account;
  }
  return 'Direct';
}

export function buildExpenseCategories(input: {
  transactions: CloudTransaction[];
  categories: CloudCategory[];
  accounts?: { id: string; name: string }[];
  currency: Currency;
  fx: FxRate | null;
  now: number;
}): ExpenseBreakdown {
  const { transactions, categories, accounts = [], currency, fx, now } = input;
  const nowDate = new Date(now);
  const currentMonth = monthOf(now);
  const currentMonthExpenses = transactionsIn(transactions, currentMonth, nowDate).filter((tx) => tx.kind === 'expense');

  let scoped = currentMonthExpenses;
  let periodLabel = monthName(currentMonth, nowDate);
  if (!scoped.length) {
    const cutoff = now - 30 * DAY;
    scoped = transactions
      .filter((tx) => tx.kind === 'expense' && tx.occurredAt >= cutoff && tx.occurredAt <= now + CLOCK_SLACK)
      .sort((a, b) => b.occurredAt - a.occurredAt);
    if (scoped.length) periodLabel = 'Last 30 days';
  }

  const categoryNames = new Map(categories.map((cat) => [cat.id, cat.name]));
  const accountNames = new Map(accounts.map((acc) => [acc.id, acc.name]));
  const grouped = new Map<string, { id: string; name: string; totalCents: number; hasUnconverted: boolean; purchases: ExpensePurchase[] }>();
  let unconvertedCount = 0;

  for (const tx of scoped) {
    const amountCents = convertCents(Math.abs(tx.amountMinor), tx.currency, currency, fx);
    const categoryName = (tx.categoryId && categoryNames.get(tx.categoryId)) || tx.description || 'Spending';
    const key = tx.categoryId ? `cat:${tx.categoryId}` : `name:${categoryName.toLowerCase()}`;
    const entry = grouped.get(key) ?? { id: key, name: categoryName, totalCents: 0, hasUnconverted: false, purchases: [] };
    if (amountCents === null) {
      entry.hasUnconverted = true;
      unconvertedCount += 1;
    } else {
      entry.totalCents += amountCents;
    }
    entry.purchases.push({
      id: tx.id,
      occurredAt: tx.occurredAt,
      dateLabel: shortDay(tx.occurredAt, now),
      merchant: tx.card?.merchant || tx.description || categoryName,
      card: formatPurchaseCard(tx, accountNames),
      amountCents,
    });
    grouped.set(key, entry);
  }

  const totalCents = [...grouped.values()].reduce((sum, g) => sum + g.totalCents, 0);
  const list: ExpenseCategoryGroup[] = [...grouped.values()]
    .sort((a, b) => b.totalCents - a.totalCents || a.name.localeCompare(b.name))
    .map((g) => ({
      ...g,
      purchases: g.purchases.sort((a, b) => b.occurredAt - a.occurredAt),
      share: totalCents > 0 ? g.totalCents / totalCents : 0,
    }));

  return { periodLabel, totalCents, unconvertedCount, categories: list };
}
