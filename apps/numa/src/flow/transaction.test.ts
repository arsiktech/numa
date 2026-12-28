import type { CloudTransaction } from '@/cloud/api';
import { createWriteIntents, offlineWriteError, staleWriteError } from '@/data/writeIntent';
import { offerTransactionUndo } from './transactionUndo';
import { changeKind, editAmount, editDate, matchesEdit, sameTransaction } from './txDraft';
import { txDeletePlan, txEditPlan, txFields, txProblems, undoSource } from './txPlan';

const original: CloudTransaction = {
  id: 'coffee', kind: 'expense', description: 'Coffee', amountMinor: 450, currency: 'EUR',
  occurredAt: new Date(2026, 9, 3, 10, 14, 23, 123).getTime(), categoryId: 'dining', accountId: 'cash',
  notes: 'Breakfast', card: { issuer: 'Demo', last4: '1234' },
};
const fields = txFields(original);
const edit = { ...fields, amountCents: 520 };
const now = new Date(2026, 9, 10, 8).getTime();

it('requires a whole valid date, retaining the exact local time for the same day', () => {
  expect(editDate(' 3 Oct 2026 ', fields.occurredAt, now)).toBe(fields.occurredAt);
  expect(editDate('3 Oct 2026 extra', fields.occurredAt, now)).toBeNull();
  expect(editDate('3 Octjunk 2026', fields.occurredAt, now)).toBeNull();
  expect(editDate('31 Feb 2026', fields.occurredAt, now)).toBeNull();
  expect(editDate('10 Oct 2026', fields.occurredAt, now)).toBe(now);
});

it('rejects fractional cents before conversion, even just above or below a valid cent', () => {
  for (const text of ['4.51001', '4.50999', '1.234', '0,125', '8.000', '1€23', '1 2', '-4']) {
    expect(editAmount(text)).toBeNull();
  }
  expect(editAmount('4,51')).toBe(451);
  expect(editAmount('€1 234,50')).toBe(123450);
  expect(editAmount('$1,234.50')).toBe(123450);
  expect(editAmount('12,500.5')).toBe(1250050);
  expect(editAmount('90 000 000 000,00')).toBe(9_000_000_000_000);
  expect(editAmount('90,000,000,000.00')).toBe(9_000_000_000_000);
});

it.each([
  '€1 234,567', '1 234,501', '1 234,509', '1 000 000,125', '90 000 000 000,004',
  '1,234 567', '10,000 000',
])('rejects mixed grouping or excess decimal digits in "%s"', text => {
  expect(editAmount(text)).toBeNull();
});

it('accepts only positive whole cents up to the finance limit', () => {
  for (const amountCents of [0, -1, 1.5, NaN, Infinity, 9_000_000_000_001]) {
    expect(txProblems({ ...fields, amountCents })).not.toEqual([]);
  }
  expect(txProblems({ ...fields, amountCents: 9_000_000_000_000 })).toEqual([]);
});

it('preserves the category on repeated taps but clears it on a kind change', () => {
  expect(changeKind(fields, 'expense').categoryId).toBe('dining');
  expect(changeKind(fields, 'income').categoryId).toBeNull();
});

it('distinguishes a new snapshot from a changed record, including data needed for delete Undo', () => {
  expect(sameTransaction(original, { ...original, card: { ...original.card! } })).toBe(true);
  for (const patch of [{ accountId: null }, { notes: null }, { card: null }, { occurredAt: now }, { amountMinor: 520 }]) {
    expect(sameTransaction(original, { ...original, ...patch })).toBe(false);
  }
  expect(matchesEdit({ ...original, amountMinor: 520 }, edit)).toBe(true);
});

it('does not undo over another edit or a deleted record', async () => {
  for (const current of [original, null]) {
    const toast = jest.fn();
    const write = jest.fn();
    offerTransactionUndo({ text: 'Saved', op: txEditPlan(original, edit).undo, edit, read: async () => current, write, toast });
    await toast.mock.calls[0][0].action.onPress();
    expect(write).not.toHaveBeenCalled();
    expect(toast.mock.calls[1][0].action).toBeUndefined();
  }
});

it('retries an interrupted restore with the same receipt and ignores duplicate Undo taps', async () => {
  const toast = jest.fn();
  const op = txDeletePlan(original, 'space').undo;
  const run = createWriteIntents(jest.fn().mockReturnValueOnce('original').mockReturnValue('different'));
  const submit = jest.fn().mockRejectedValueOnce(new Error('lost response')).mockResolvedValue('restored');
  offerTransactionUndo({ text: 'Deleted', op, write: action => run(action, submit), read: jest.fn(), toast });
  const first = toast.mock.calls[0][0].action;
  await Promise.all([first.onPress(), first.onPress()]);
  const retry = toast.mock.calls[1][0].action;
  expect(retry.label).toBe('Retry');
  await Promise.all([retry.onPress(), retry.onPress()]);
  expect(submit.mock.calls).toEqual([['original'], ['original']]);
  expect(op.args).toMatchObject({ accountId: 'cash', card: original.card, categoryId: 'dining', notes: original.notes, amount: 4.5 });
});

it('offers a retry offline but never after a space change', async () => {
  const toast = jest.fn();
  const write = jest.fn().mockRejectedValueOnce(offlineWriteError()).mockRejectedValueOnce(staleWriteError());
  offerTransactionUndo({ text: 'Deleted', op: txDeletePlan(original, 'space').undo, write, read: jest.fn(), toast });
  await toast.mock.calls[0][0].action.onPress();
  await toast.mock.calls[1][0].action.onPress();
  expect(toast.mock.calls[2][0].action).toBeUndefined();
});

it('never reassigns a deleted category on restore, but retains an unchanged historical link', () => {
  const available = [{ id: 'dining', name: 'Dining', kind: 'expense' as const }];
  expect(undoSource(original, available)).toBe(original);
  expect(undoSource(original, [], edit)).toBe(original);
  const old = undoSource(original, []);
  expect(txDeletePlan(old, 'space').undo.args).not.toHaveProperty('categoryId');
  const cleared = { ...edit, categoryId: null };
  expect(txEditPlan(undoSource(original, [], cleared), cleared).undo.args.categoryId).toBeNull();
});
