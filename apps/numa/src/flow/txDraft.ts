import { parseDate } from '@/ask/parse';
import type { CloudTransaction } from '@/cloud/api';
import { parseAmount } from '@/domain/amount';
import { longDay } from '@/domain/freshness';
import { txFields, type TxFields } from './txPlan';

/** Check the digits before numeric conversion. A tiny fraction must never disappear into float tolerance. */
export function editAmount(input: string): number | null {
  const text = input.trim().replace(/^[€$]|[€$]$/g, '').trim();
  const grouped = /^[1-9]\d{0,2}(?:(?:,\d{3})+|(?: \d{3})+)(?:\.\d{1,2})?$/.test(text);
  const decimal = /^(?:\d+|[1-9]\d{0,2}(?: \d{3})+)?[.,]\d{1,2}$/.test(text);
  if (!grouped && !decimal && !/^\d+$/.test(text)) return null;
  const cents = Math.round(parseAmount(text) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

/** A date field must match in full. Ask's parser also accepts dates embedded in a sentence. */
export function editDate(text: string, original: number, now: number): number | null {
  const value = text.trim();
  const parsed = parseDate(value, new Date(now), 'past');
  if (!parsed || parsed.match !== value) return null;
  // Ask accepts any suffix after a three-letter month when scanning natural language.
  const word = value.match(/[a-z]{3,}/i)?.[0].toLowerCase();
  if (word && !['today', 'tomorrow', 'yesterday', 'day', 'days'].includes(word)) {
    const month = new Date(parsed.at).toLocaleDateString('en-GB', { month: 'long' }).toLowerCase();
    if (word !== month && word !== month.slice(0, 3) && !(month === 'september' && word === 'sept')) return null;
  }
  if (longDay(parsed.at) === longDay(original)) return original;
  return longDay(parsed.at) === longDay(now) ? now : parsed.at;
}

export function changeKind(fields: TxFields, kind: TxFields['kind']): TxFields {
  return fields.kind === kind ? fields : { ...fields, kind, categoryId: null };
}

/** Only compare values carried by the transaction API. A new snapshot alone isn't a conflict. */
export function sameTransaction(a: CloudTransaction, b: CloudTransaction): boolean {
  return a.id === b.id && a.occurredAt === b.occurredAt && a.kind === b.kind
    && a.description === b.description && a.currency === b.currency && a.amountMinor === b.amountMinor
    && a.categoryId === b.categoryId && a.accountId === b.accountId && a.notes === b.notes
    && JSON.stringify(a.card ?? null) === JSON.stringify(b.card ?? null);
}

export function matchesEdit(row: CloudTransaction, edit: TxFields): boolean {
  const fields = txFields(row);
  return fields.description === edit.description.trim() && fields.kind === edit.kind
    && fields.currency === edit.currency && fields.amountCents === edit.amountCents
    && fields.occurredAt === edit.occurredAt && fields.categoryId === edit.categoryId;
}
