import { MAX_MINOR_UNITS } from '../../../../convex/lib/finance';
import type { Op } from '@/ask/plan';
import type { CloudCategory, CloudCurrency, CloudTransaction } from '@/cloud/api';

export type TxFields = { description: string; kind: 'income' | 'expense'; amountCents: number; currency: CloudCurrency; occurredAt: number; categoryId: string | null };
export const txFields = (t: CloudTransaction): TxFields => ({ description: t.description, kind: t.kind, amountCents: Math.abs(t.amountMinor), currency: t.currency, occurredAt: t.occurredAt, categoryId: t.categoryId });

/** An unchanged historical link can stay in place, but the server rejects assigning a deleted category again. */
export function undoSource(tx: CloudTransaction, categories: CloudCategory[], edit?: TxFields): CloudTransaction {
  if (!tx.categoryId || (edit?.categoryId === tx.categoryId && edit.kind === tx.kind)) return tx;
  return categories.some(c => c.id === tx.categoryId && c.kind === tx.kind) ? tx : { ...tx, categoryId: null };
}

const update = (id: string, f: TxFields): Op => ({ fn: 'updateTransaction', args: { id, description: f.description.trim(), kind: f.kind, amount: f.amountCents / 100, currency: f.currency, occurredAt: f.occurredAt, categoryId: f.categoryId } });

/** Save writes the new fields; Undo writes the old ones back to the same transaction. */
export function txEditPlan(t: CloudTransaction, after: TxFields): { apply: Op; undo: Op } {
  return { apply: update(t.id, after), undo: update(t.id, txFields(t)) };
}

/** Delete removes it; Undo re-creates it with the same fields and account, so account balances come back too. */
export function txDeletePlan(t: CloudTransaction, portfolioId: string): { apply: Op; undo: Op } {
  return {
    apply: { fn: 'deleteTransaction', args: { id: t.id } },
    undo: {
      fn: 'createTransaction',
      args: {
        portfolioId, occurredAt: t.occurredAt, description: t.description, kind: t.kind, amount: Math.abs(t.amountMinor) / 100, currency: t.currency,
        ...(t.categoryId ? { categoryId: t.categoryId } : {}), ...(t.accountId ? { accountId: t.accountId } : {}), ...(t.notes ? { notes: t.notes } : {}), ...(t.card ? { card: t.card } : {}),
      },
    },
  };
}

export function txProblems(f: TxFields): string[] {
  const out: string[] = [];
  if (!f.description.trim()) out.push('Add what it was for.');
  if (!Number.isSafeInteger(f.amountCents) || f.amountCents <= 0) out.push('Use a positive amount with up to two decimal places.');
  else if (f.amountCents > MAX_MINOR_UNITS) out.push('The largest supported amount is 90,000,000,000.');
  return out;
}
