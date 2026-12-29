import { useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';

import type { CloudCategory, CloudTransaction } from '@/cloud/api';
import { longDay } from '@/domain/freshness';
import { useTheme } from '@/theme/theme';
import { choiceKeys } from '@/ui/keys';
import { Field, Seg } from '@/ui/form';
import { Txt } from '@/ui/Txt';
import { changeKind, editAmount, editDate, matchesEdit } from './txDraft';
import { txFields, txProblems, type TxFields } from './txPlan';

type Props = {
  original: CloudTransaction;
  now: number;
  categories: CloudCategory[];
  busy: boolean;
  onSave: (fields: TxFields) => void;
  onCancel: () => void;
};

export function TransactionEditor({ original, now, categories, busy, onSave, onCancel }: Props) {
  const { c } = useTheme();
  const [form, setForm] = useState(() => txFields(original));
  const [amount, setAmount] = useState(() => (form.amountCents / 100).toFixed(2));
  const [day, setDay] = useState(() => longDay(original.occurredAt));
  const occurredAt = editDate(day, original.occurredAt, now);
  const fields = { ...form, amountCents: editAmount(amount) ?? 0, occurredAt: occurredAt ?? original.occurredAt };
  const choices = categories.filter(x => x.kind === form.kind);
  const entry = choices.some(c => c.id === form.categoryId) ? form.categoryId : null;
  const problems = txProblems(fields);
  if (occurredAt === null) problems.push('Enter a date like 3 Oct 2026.');
  if (form.categoryId && form.categoryId !== original.categoryId && !choices.some(x => x.id === form.categoryId)) {
    problems.push('That category is no longer available. Choose another.');
  }
  const disabled = busy || problems.length > 0 || matchesEdit(original, fields);
  return (
    <View style={{ marginTop: 24, gap: 16 }}>
      <Seg label="Kind" disabled={busy} options={[['expense', 'Spent'], ['income', 'Received']]} value={form.kind}
        onChange={kind => setForm(f => changeKind(f, kind))} />
      <Field label="What for" disabled={busy} value={form.description} onChangeText={description => setForm(f => ({ ...f, description }))} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        <Field label="Amount" disabled={busy} numeric value={amount} onChangeText={setAmount} />
        <Field label="Date" disabled={busy} value={day} onChangeText={setDay} />
      </View>
      <View style={{ gap: 4 }}>
        <Txt v="small" c="ink2">Category</Txt>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }} accessibilityRole="radiogroup" accessibilityLabel="Category">
          {[{ id: null, name: 'None' }, ...choices].map(x => (
            <Pressable key={x.id ?? 'none'} disabled={busy} onPress={() => setForm(f => ({ ...f, categoryId: x.id }))}
              {...(busy ? {} : choiceKeys(x.id === entry))}
              accessibilityRole="radio" aria-checked={form.categoryId === x.id}
              style={({ pressed }) => ({
                minHeight: 44, maxWidth: '100%', paddingHorizontal: 12, borderRadius: 999, justifyContent: 'center',
                backgroundColor: form.categoryId === x.id ? c.ink : c.s2, opacity: pressed ? 0.72 : 1,
              })}>
              <Txt v="small" style={{ fontFamily: 'Manrope_700Bold', color: form.categoryId === x.id ? c.bg : c.ink }}>{x.name}</Txt>
            </Pressable>
          ))}
        </View>
      </View>
      <View style={{ gap: 4 }}>
        <Seg label="Currency" disabled={busy || !!original.accountId} options={[['EUR', '€ EUR'], ['USD', '$ USD']]} value={form.currency}
          onChange={currency => setForm(f => ({ ...f, currency }))} />
        {!!original.accountId && <Txt v="small" c="ink2">Currency matches the linked cash account.</Txt>}
      </View>
      {problems.length > 0 && <Txt v="small" c="warn" accessibilityLiveRegion="polite">{problems[0]}</Txt>}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Pressable onPress={() => { if (!disabled) onSave(fields); }} disabled={disabled} accessibilityLabel="Save" accessibilityRole="button"
          style={({ pressed }) => ({ minHeight: 48, minWidth: 96, alignItems: 'center', justifyContent: 'center', borderRadius: 999, backgroundColor: disabled ? c.s2 : c.ink, opacity: pressed ? 0.72 : 1 })}>
          {busy ? <ActivityIndicator color={c.ink} /> : <Txt v="cardTitle" c={disabled ? 'ink3' : 'bg'}>Save</Txt>}
        </Pressable>
        <Pressable onPress={onCancel} disabled={busy} accessibilityRole="button" style={{ minHeight: 48, paddingHorizontal: 16, justifyContent: 'center' }}>
          <Txt v="cardTitle">Cancel</Txt>
        </Pressable>
      </View>
    </View>
  );
}
