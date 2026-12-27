import { useConvex } from 'convex/react';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';

import { cloud as api, type CloudCategory, type CloudTransaction } from '@/cloud/api';
import { useSession } from '@/cloud/session';
import { useCloudData } from '@/data/cloud';
import { useTransaction } from '@/data/ledger';
import { useNavigationWriter } from '@/data/NavigationWriter';
import { offlineWriteError, WriteRefusedError } from '@/data/writeIntent';
import { formatMoney } from '@/domain/money';
import { cashbackShare, formatAmount, noteRepeatsCard, rateText, whenOf } from '@/flow/card';
import { TransactionEditor } from '@/flow/TransactionEditor';
import { offerTransactionUndo } from '@/flow/transactionUndo';
import { sameTransaction } from '@/flow/txDraft';
import { txDeletePlan, txEditPlan, undoSource, type TxFields } from '@/flow/txPlan';
import { useTheme } from '@/theme/theme';
import { useMoney } from '@/ui/money';
import { Screen } from '@/ui/Screen';
import { useToast } from '@/ui/Toast';
import { Txt } from '@/ui/Txt';

/** One transaction: what it was, when, and in which category; edit or delete with Undo. */
export default function TransactionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  if (useSession().kind !== 'signedIn') return <Screen><Txt v="body" c="ink2" style={{ marginTop: 20 }}>Sign in to see your transactions.</Txt></Screen>;
  return <Loaded id={id} />;
}

function Loaded({ id }: { id: string }) {
  const cloud = useCloudData();
  const ready = cloud.status === 'ready' ? cloud : null;
  const tx = useTransaction(ready?.snapshot ?? null, ready?.portfolioId ?? null, id);
  if (cloud.status === 'error') return (
    <Screen>
      <Txt c="ink2" accessibilityRole="alert" style={{ marginTop: 16 }}>{cloud.message}</Txt>
      <Pressable onPress={cloud.retry} accessibilityRole="button" style={{ minHeight: 48, justifyContent: 'center' }}>
        <Txt v="cardTitle">Try again</Txt>
      </Pressable>
    </Screen>
  );
  if (cloud.status === 'needsSpace') return <Screen><Txt c="ink2">Choose a space to see its transactions.</Txt></Screen>;
  if (!ready || tx === undefined) return <Screen><ActivityIndicator style={{ marginTop: 60 }} accessibilityLabel="Loading" /></Screen>;
  if (!tx) return <Screen><Txt c="ink2" style={{ marginTop: 20 }}>This transaction isn’t here anymore. It may have been deleted.</Txt></Screen>;
  const canEdit = ready.space.role === 'owner' || ready.space.role === 'editor';
  return (
    <Screen>
      <Detail key={`${ready.boot.profile.userId}:${ready.portfolioId}:${tx.id}:${canEdit}`} tx={tx}
        now={ready.now} portfolioId={ready.portfolioId} categories={ready.snapshot.categories} canEdit={canEdit} />
    </Screen>
  );
}

type Intent = { kind: 'edit' | 'delete'; original: CloudTransaction };
type Props = { tx: CloudTransaction; now: number; portfolioId: string; categories: CloudCategory[]; canEdit: boolean };

function Detail({ tx, now, portfolioId, categories, canEdit }: Props) {
  const { c } = useTheme();
  const { mask } = useMoney();
  const convex = useConvex();
  const write = useNavigationWriter();
  const navigation = useNavigation();
  const toast = useToast();
  const [intent, setIntent] = useState<Intent | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const income = tx.kind === 'income';
  const category = categories.find(x => x.id === tx.categoryId && x.kind === tx.kind)?.name ?? null;
  const changed = intent && !sameTransaction(tx, intent.original);
  const cancel = () => { setError(null); setIntent(null); };

  async function submit(edit?: TxFields) {
    if (!intent || changed || pending.current || !canEdit) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    const original = intent.original;
    const source = undoSource(original, categories, edit);
    const plan = edit ? txEditPlan(source, edit) : txDeletePlan(source, portfolioId);
    try {
      await write(plan.apply);
      setIntent(null);
      if (!edit && navigation.isFocused()) {
        if (router.canGoBack()) router.back();
        else router.replace('/flow');
      }
      offerTransactionUndo({
        text: edit ? `${edit.description.trim()} saved` : `${original.description} deleted`,
        op: plan.undo, edit, write, toast,
        read: async () => {
          if (!convex.connectionState().isWebSocketConnected) throw offlineWriteError();
          return convex.query(api.transaction, { portfolioId, id: original.id });
        },
      });
    } catch (e) {
      const message = e instanceof WriteRefusedError
        ? (e.reason === 'offline' ? 'You’re offline. Reconnect and try again.' : 'Your account or space changed. Reopen this transaction.')
        : edit ? 'Couldn’t confirm the save. Check the details and try again.' : 'Couldn’t confirm the deletion. Try again.';
      if (navigation.isFocused()) setError(message);
      else toast({ text: message });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <View>
      <Txt v="small" c="ink3" style={{ marginTop: 6 }}>{income ? 'INCOME' : 'SPENDING'}{category ? ` · ${category.toUpperCase()}` : ''}</Txt>
      <Txt v="title" accessibilityRole="header" style={{ marginTop: 4 }}>{tx.description}</Txt>
      <Txt v="figure" style={{ marginTop: 10, fontSize: 34, lineHeight: 40, color: income ? c.upInk : c.ink }}>{mask((income ? '+' : '−') + formatMoney(Math.abs(tx.amountMinor), tx.currency, { cents: true }))}</Txt>
      <Txt v="body" c="ink2" style={{ marginTop: 6 }}>{whenOf(tx.occurredAt)}</Txt>
      {intent?.kind !== 'edit' && <CardDetailsView tx={tx} category={category} />}

      {intent && tx.categoryId && !category && (
        <Txt v="small" c="warn" style={{ marginTop: 16 }}>The old category is unavailable. Undo can’t reassign it.</Txt>
      )}
      {!canEdit ? (
        <Txt c="ink2" style={{ marginTop: 16 }}>You have read-only access to this space.</Txt>
      ) : changed && !busy ? (
        <View style={{ marginTop: 16, padding: 16, borderRadius: 18, backgroundColor: c.s1 }}>
          <Txt c="warn" accessibilityRole="alert">This transaction changed while it was open. Review the latest details before trying again.</Txt>
          <Pressable onPress={cancel} accessibilityRole="button" style={{ minHeight: 48, justifyContent: 'center' }}>
            <Txt v="cardTitle">Review change</Txt>
          </Pressable>
        </View>
      ) : intent?.kind === 'edit' ? (
        <TransactionEditor original={intent.original} now={now} categories={categories} busy={busy} onSave={submit} onCancel={cancel} />
      ) : intent?.kind === 'delete' ? (
        <View style={{ marginTop: 24, padding: 16, borderRadius: 18, backgroundColor: c.s1, gap: 12 }}>
          <Txt v="cardTitle">Delete this transaction?</Txt>
          <Txt c="ink2">It will leave this month’s flow. Undo is available for a few seconds.</Txt>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Pressable onPress={() => submit()} disabled={busy} accessibilityLabel="Delete" accessibilityRole="button"
              style={{ minHeight: 48, paddingHorizontal: 20, borderRadius: 999, backgroundColor: c.down, justifyContent: 'center' }}>
              {busy ? <ActivityIndicator color={c.onDown} /> : <Txt v="cardTitle" c="onDown">Delete</Txt>}
            </Pressable>
            <Pressable onPress={cancel} disabled={busy} accessibilityRole="button" style={{ minHeight: 48, paddingHorizontal: 16, justifyContent: 'center' }}>
              <Txt v="cardTitle">Cancel</Txt>
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={{ marginTop: 24, flexDirection: 'row', gap: 8 }}>
          <Pressable onPress={() => setIntent({ kind: 'edit', original: tx })} accessibilityRole="button"
            style={{ minHeight: 48, paddingHorizontal: 20, borderRadius: 999, backgroundColor: c.ink, justifyContent: 'center' }}>
            <Txt v="cardTitle" c="bg">Edit</Txt>
          </Pressable>
          <Pressable onPress={() => setIntent({ kind: 'delete', original: tx })} accessibilityRole="button"
            style={{ minHeight: 48, paddingHorizontal: 16, justifyContent: 'center' }}>
            <Txt v="cardTitle" c="down">Delete</Txt>
          </Pressable>
        </View>
      )}
      {error && !changed && <Txt c="down" style={{ marginTop: 12 }} accessibilityRole="alert">{error}</Txt>}
    </View>
  );
}

/** What the card statement says about a purchase: card, charge and rate, cashback, merchant. */
function CardDetailsView({ tx, category }: { tx: CloudTransaction; category: string | null }) {
  const { c } = useTheme();
  const { mask, hidden } = useMoney();
  const card = tx.card;
  const rate = rateText(tx);
  const share = cashbackShare(tx);
  const charged = card?.billed && card.billed.currency !== tx.currency ? card.billed : null;
  const rows: [string, string][] = [];
  if (card?.original && card.original.currency !== tx.currency) rows.push(['Price where bought', mask(formatAmount(card.original.amount, card.original.currency))]);
  if (card?.merchant) rows.push(['Merchant', card.merchant]);
  if (card?.mccName || card?.mcc) rows.push(['Merchant type', [card.mccName, card.mcc ? `MCC ${card.mcc}` : null].filter(Boolean).join(' · ')]);
  rows.push(['Category', category ?? 'None']);
  if (tx.notes && !noteRepeatsCard(tx)) rows.push(['Note', mask(tx.notes)]);
  if (card) rows.push(['Source', [`${card.issuer} statement`, card.status?.toLowerCase()].filter(Boolean).join(', ')]);
  return (
    <View style={{ marginTop: 16, gap: 14 }}>
      {card && (
        <View style={{ padding: 16, borderRadius: 18, backgroundColor: c.s1, gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ width: 48, height: 24, borderRadius: 5, backgroundColor: c.s2, borderWidth: 1, borderColor: c.line2, alignItems: 'center', justifyContent: 'center' }}>
              <Txt v="label" c="ink2">CARD</Txt>
            </View>
            <View style={{ flex: 1 }}>
              <Txt v="cardTitle">{card.issuer} card{card.last4 ? ` ••${card.last4}` : ''}</Txt>
              {card.mode && <Txt v="small" c="ink2">{/borrow/i.test(card.mode) ? `${card.mode}: paid from your ${card.issuer} credit line` : card.mode}</Txt>}
            </View>
          </View>
          {(charged || card.cashback) && (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {charged && (
                <View style={{ flex: 1, padding: 12, borderRadius: 14, backgroundColor: c.s2, gap: 2 }}>
                  <Txt v="label" c="ink2">CHARGED</Txt>
                  <Txt v="figure" style={{ fontSize: 15 }}>{mask(formatAmount(charged.amount, charged.currency))}</Txt>
                  {!hidden && rate && <Txt v="small" c="ink2">{rate}</Txt>}
                </View>
              )}
              {card.cashback && (
                <View style={{ flex: 1, padding: 12, borderRadius: 14, backgroundColor: c.upBg, gap: 2 }}>
                  <Txt v="label" c="upInk">CASHBACK</Txt>
                  <Txt v="figure" style={{ fontSize: 15, color: c.upInk }}>{mask(`+${formatAmount(card.cashback.amount, card.cashback.currency)}`)}</Txt>
                  {!hidden && share !== null && <Txt v="small" c="ink2">{(share * 100).toFixed(1)}% back</Txt>}
                </View>
              )}
            </View>
          )}
        </View>
      )}
      <View>
        {rows.map(([label, value], i) => (
          <View key={label} style={{ minHeight: 48, paddingVertical: 10, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 16, borderBottomWidth: i === rows.length - 1 ? 0 : 1, borderBottomColor: c.line }}>
            <Txt v="body" c="ink2">{label}</Txt>
            <Txt v="small" style={{ flexShrink: 1, textAlign: 'right' }} selectable>{value}</Txt>
          </View>
        ))}
      </View>
    </View>
  );
}
