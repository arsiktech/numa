import { Link } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';

import { MAX_MINOR_UNITS } from '../../../../../convex/lib/finance';
import type { CloudCategory, CloudTransaction } from '@/cloud/api';
import { useSession } from '@/cloud/session';
import { useCloudData } from '@/data/cloud';
import { useMonthLedger } from '@/data/ledger';
import { demoTransactions } from '@/data/demo';
import { convertCents, type FxRate } from '@/data/fx';
import { summarizeFlow } from '@/domain/flow';
import { shortDay } from '@/domain/freshness';
import type { Currency } from '@/domain/types';
import { monthCalendar } from '@/flow/calendar';
import { monthCashback, rowDetails } from '@/flow/card';
import { SpendCalendar } from '@/flow/SpendCalendar';
import { availableMonths, monthName, monthOf, monthReport, sameMonth, type MonthKey } from '@/flow/month';
import { mrr, recurringRows, type RecurringRow } from '@/flow/recurring';
import { Spending } from '@/flow/Spending';
import { Streams } from '@/flow/Streams';
import { useTheme } from '@/theme/theme';
import { CurrencyScope, useMoney } from '@/ui/money';
import { BarButtons, PinnedScreen } from '@/ui/PinnedScreen';
import { choiceKeys } from '@/ui/keys';
import { SkeletonBlocks } from '@/ui/Skeleton';
import { PortfolioStatus } from '@/ui/PortfolioStatus';
import { Txt } from '@/ui/Txt';

type FlowData = {
  currency: Currency;
  now: number;
  months: MonthKey[];
  categories: CloudCategory[];
  fx: FxRate | null;
  recurring: RecurringRow[];
  portfolioId: string | null;
  canAdd: boolean;
};

export default function FlowScreen() {
  return useSession().kind === 'signedIn' ? <CloudFlow /> : <DemoFlow />;
}

function DemoFlow() {
  const now = new Date(2026, 9, 11, 12).getTime();
  return <FlowView data={{ currency: 'EUR', now, months: [monthOf(now)], categories: [], fx: null, recurring: [], portfolioId: null, canAdd: false }} />;
}

function CloudFlow() {
  const cloud = useCloudData();
  const data = useMemo<FlowData | null>(() => {
    if (cloud.status !== 'ready') return null;
    const { snapshot, fx, now } = cloud;
    const currency = cloud.data.currency;
    const date = new Date(now);
    return {
      canAdd: cloud.space.role === 'owner' || cloud.space.role === 'editor',
      currency, now, portfolioId: cloud.portfolioId, months: availableMonths(snapshot.transactions, date, snapshot.oldestTransactionAt),
      categories: snapshot.categories, fx, recurring: recurringRows(snapshot.recurring ?? [], currency, fx, now),
    };
  }, [cloud]);
  if (cloud.status === 'error' || cloud.status === 'needsSpace') return <Shell><PortfolioStatus /></Shell>;
  if (!data) return <Shell><SkeletonBlocks /></Shell>;
  return <FlowView key={data.portfolioId} data={data} />;
}

function PageTitle({ text, compact }: { text: string; compact: boolean }) {
  return compact
    ? <Txt v="body" accessibilityRole="header" numberOfLines={1} style={{ fontFamily: 'Manrope_700Bold', fontSize: 17 }} maxFontSizeMultiplier={1.2}>{text}</Txt>
    : <Txt v="title" accessibilityRole="header">{text}</Txt>;
}

/** Flow's page inside the shared pinned bar. `nav` replaces the plain title once a month is shown. */
function Shell({ children, nav, demo = false }: { children: React.ReactNode; nav?: (compact: boolean) => React.ReactNode; demo?: boolean }) {
  return (
    <PinnedScreen title="Flow" maxWidth={1040} nav={nav ?? ((compact) => <PageTitle text="Flow" compact={compact} />)} buttons={(compact) => <BarButtons demo={demo} compact={compact} />}>
      {children}
    </PinnedScreen>
  );
}

const lenses = ['Streams', 'Spending', 'Calendar'] as const;
type Lens = typeof lenses[number];

function FlowView({ data }: { data: FlowData }) {
  const { months, portfolioId } = data;
  const [picked, setPicked] = useState<MonthKey | null>(null);
  const [lens, setLens] = useState<Lens>('Streams');
  // Stay on the current month over midnight, and recover if the oldest row was deleted.
  const indexOf = (value: MonthKey | null) => value ? Math.max(0, months.findIndex(m => sameMonth(m, value))) : months.length - 1;
  const idx = indexOf(picked);
  const month = months[idx];
  const go = (by: number) => setPicked(previous => {
    const next = indexOf(previous) + by;
    return next === months.length - 1 ? null : months[next] ?? previous;
  });
  const props = { data, month, lens, setLens };
  const label = monthName(month, new Date(data.now));
  const title = <Txt v="body" style={{ fontFamily: 'Manrope_700Bold', minWidth: 96, textAlign: 'center' }} maxFontSizeMultiplier={1.4}>{label}</Txt>;
  return (
    <CurrencyScope currency={data.currency}>
      <Shell demo={!portfolioId} nav={(compact) => (
        <View style={{ flexDirection: 'row', flexWrap: compact ? 'nowrap' : 'wrap', alignItems: 'center', justifyContent: compact ? 'flex-start' : 'space-between' }}>
          {!compact && <PageTitle text="Flow" compact={false} />}
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Pressable onPress={() => go(-1)} disabled={idx <= 0} accessibilityRole="button" accessibilityLabel="Previous month" style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}><Txt v="section" c={idx <= 0 ? 'ink3' : 'ink'} maxFontSizeMultiplier={1.3}>‹</Txt></Pressable>
            {idx === months.length - 1 ? title : (
              <Pressable onPress={() => setPicked(null)} accessibilityRole="button" accessibilityLabel={`${label}. Return to this month`}
                style={{ minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
                {title}
                <Txt v="small" c="ink2" style={{ textDecorationLine: 'underline' }}>This month</Txt>
              </Pressable>
            )}
            <Pressable onPress={() => go(1)} disabled={idx >= data.months.length - 1} accessibilityRole="button" accessibilityLabel="Next month" style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}><Txt v="section" c={idx >= data.months.length - 1 ? 'ink3' : 'ink'} maxFontSizeMultiplier={1.3}>›</Txt></Pressable>
          </View>
        </View>
      )}>
        {portfolioId
          ? <CloudMonth {...props} portfolioId={portfolioId} />
          : <Report {...props} ledger={demoTransactions()} />}
      </Shell>
    </CurrencyScope>
  );
}

type MonthProps = { data: FlowData; month: MonthKey; lens: Lens; setLens: (lens: Lens) => void };

/** A recent snapshot may contain only part of an older month. Wait for its own ledger. */
function CloudMonth({ portfolioId, ...props }: MonthProps & { portfolioId: string }) {
  const ledger = useMonthLedger(portfolioId, props.month);
  if (!ledger) return <SkeletonBlocks />;
  return <Report key={`${props.month.year}-${props.month.month}`} {...props} ledger={ledger} />;
}

function Report({ data, month, ledger, lens, setLens }: MonthProps & { ledger: CloudTransaction[] }) {
  const { c } = useTheme();
  const { money, mask, hidden } = useMoney();
  const { width } = useWindowDimensions();
  const [focus, setFocus] = useState<string | null>(null);
  const [day, setDay] = useState<number | null>(null);
  const choose = (next: Lens) => { setLens(next); setFocus(null); setDay(null); };
  const { flow, transactions, missing } = monthReport({ categories: data.categories, transactions: ledger }, month, data.currency, data.fx, new Date(data.now));
  const sum = summarizeFlow(flow);
  if (![sum.inCents, sum.outCents].every(value => Number.isSafeInteger(value) && value <= MAX_MINOR_UNITS)) {
    return <Txt c="warn" accessibilityRole="alert">This month’s totals are outside the supported range.</Txt>;
  }
  const spending = lens === 'Spending';
  const lines = spending ? flow.outgoing : [...flow.incoming, ...flow.outgoing];
  const focused = lines.find(line => line.id === focus);
  const cal = lens === 'Calendar' ? monthCalendar(transactions, month, data.currency, data.fx, data.now) : null;
  const selectedDay = cal && day !== null ? cal.days[day - 1] : null;
  const filter = selectedDay?.txIds ?? focused?.txIds;
  const ids = filter && new Set(filter);
  const txs = transactions.filter(t => ids ? ids.has(t.id) : !spending || t.kind === 'expense');
  const cashback = monthCashback(transactions, data.currency, data.fx);
  const names = new Map(data.categories.map(x => [x.id, x.name]));
  const products = mrr(data.recurring);
  const empty = transactions.length === 0;
  const current = sameMonth(month, monthOf(data.now));
  const unknown = flow.unconverted.length;
  const priced = transactions.length > unknown;
  const exact = (cents: number) => money(cents, { cents: cents % 100 !== 0 });
  const incoming = missing.income && !flow.incoming.length ? '—' : exact(sum.inCents);
  const outgoing = missing.expense && !flow.outgoing.length ? '—' : exact(sum.outCents);
  const kept = Math.round(sum.keptShare * 100);
  const rate = kept === 0 && sum.keptCents > 0 ? '<1' : kept;
  const cashbackAmount = cashback && cashback.count !== cashback.unknown ? `+${money(cashback.cents, { cents: true })}` : '—';

  return (
    <>
      <View style={{ marginTop: 8 }}>
        {empty ? (
          <Txt v="section" c="ink2">Nothing logged in {flow.month}</Txt>
        ) : unknown ? (
          <Txt v="title" accessibilityRole="header">Waiting for an exchange rate</Txt>
        ) : sum.keptCents >= 0 ? (
          <Txt v="title" c="upInk">You kept {exact(sum.keptCents)}</Txt>
        ) : (
          <Txt v="title" c="down">{exact(-sum.keptCents)} more out than in</Txt>
        )}
        {priced && (
          <Txt v="body" c="ink2" style={{ marginTop: 4 }}>
            {hidden ? 'Amounts hidden' : `${unknown ? 'So far, ' : ''}${incoming} in · ${outgoing} out${!unknown && sum.inCents > 0 && sum.keptCents >= 0 ? ` · ${rate}% kept` : ''}`}
          </Txt>
        )}
        {unknown > 0 && <Txt v="small" c="warn" accessibilityLiveRegion="polite" style={{ marginTop: 4 }}>{unknown} {unknown === 1 ? 'transaction is' : 'transactions are'} left out of totals until the rate loads.</Txt>}
        {ledger.length >= 2000 && <Txt v="small" c="warn" style={{ marginTop: 4 }}>Only the first 2,000 records are available. This month may be incomplete.</Txt>}
        {cashback && (
          <View style={{ marginTop: 12, padding: 12, borderRadius: 18, backgroundColor: c.upBg, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <Txt v="small" c="upInk" style={{ fontFamily: 'Manrope_700Bold' }}>Cashback in {flow.month}</Txt>
              <Txt v="small" c="ink2">From {cashback.count} card {cashback.count === 1 ? 'purchase' : 'purchases'}{!hidden && cashback.share !== null ? ` · about ${(cashback.share * 100).toFixed(1)}% back` : ''}{cashback.unknown ? ` · ${cashback.unknown} in another currency left out` : ''}</Txt>
            </View>
            <Txt v="figure" c="upInk">{cashbackAmount}</Txt>
          </View>
        )}
      </View>

      {empty ? (
        <View style={{ marginTop: 20, padding: 16, borderRadius: 18, backgroundColor: c.s1 }}>
          <Txt v="body" c="ink2">{current ? 'Add income or spending to see how money moved this month.' : 'Use the arrows to check another month.'}</Txt>
          {current && data.canAdd && (
            <Link href="/ask" asChild>
              <Pressable accessibilityRole="link" style={{ alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' }}>
                <Txt v="cardTitle">Add a transaction ›</Txt>
              </Pressable>
            </Link>
          )}
        </View>
      ) : (
        <View style={{ marginTop: 16 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, padding: 3, borderRadius: 999, backgroundColor: c.s1, alignSelf: 'flex-start', marginBottom: lens === 'Streams' ? 0 : 16 }} accessibilityRole="tablist" accessibilityLabel="Flow view">
            {lenses.map(label => (
              <Pressable key={label} onPress={() => choose(label)} {...choiceKeys(lens === label)} accessibilityRole="tab" aria-selected={lens === label}
                style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: width < 375 ? 6 : 14, borderRadius: 999, justifyContent: 'center', backgroundColor: lens === label ? c.s2 : 'transparent', opacity: pressed ? 0.72 : 1 })}>
                <Txt v="small" style={{ fontFamily: 'Manrope_700Bold', color: lens === label ? c.ink : c.ink2 }}>{label}</Txt>
              </Pressable>
            ))}
          </View>
          {cal ? <SpendCalendar cal={cal} now={data.now} selected={day} onSelect={setDay} />
            : !priced ? null
            : spending ? <Spending partial={missing.expense > 0} lines={flow.outgoing} total={sum.outCents} focus={focused?.id ?? null} onFocus={setFocus} />
            : <Streams partial={unknown > 0} flow={flow} focus={focused?.id ?? null} onFocus={setFocus} />}
        </View>
      )}

      {focused && (
        <View style={{ marginTop: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 12, borderRadius: 18, backgroundColor: c.s1 }}>
          <View style={{ flex: 1 }}>
            <Txt v="small" c="ink2" accessibilityLiveRegion="polite">FOLLOWING · {txs.length} {txs.length === 1 ? 'transaction' : 'transactions'}</Txt>
            <Txt v="cardTitle" accessibilityRole="header">{focused.label} · {exact(focused.cents)}</Txt>
          </View>
          <Pressable onPress={() => setFocus(null)} accessibilityRole="button" style={{ minHeight: 44, paddingHorizontal: 12, justifyContent: 'center' }}><Txt v="cardTitle">Clear filter</Txt></Pressable>
        </View>
      )}

      {txs.length > 0 && (
        <View style={{ marginTop: focused ? 4 : 24 }}>
          {!focused && <Txt v="section" accessibilityRole="header">{selectedDay ? new Date(selectedDay.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }) : spending ? 'Purchases' : 'Transactions'}</Txt>}
          {txs.map((t, i) => {
            const cents = convertCents(Math.abs(t.amountMinor), t.currency, data.currency, data.fx);
            const income = t.kind === 'income';
            const detail = rowDetails(t);
            const meta = [!focused && t.categoryId ? names.get(t.categoryId) : null, shortDay(t.occurredAt, data.now), ...detail.meta.map(mask)];
            const style = { minHeight: 56, paddingVertical: 8, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, borderBottomWidth: i === txs.length - 1 ? 0 : 1, borderBottomColor: c.line };
            const row = (
              <>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Txt v="body" style={{ fontFamily: 'Manrope_600SemiBold' }} numberOfLines={1}>{t.description}</Txt>
                  <Txt v="small" c="ink2" numberOfLines={1}>{meta.filter(Boolean).join(' · ')}</Txt>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Txt v="figure" c={income ? 'upInk' : 'ink'}>{cents === null ? '—' : (income ? '+' : '−') + exact(cents)}</Txt>
                  {cents === null && <Txt v="small" c="warn">{t.currency} · Rate unavailable</Txt>}
                  {detail.extra && !hidden && <Txt v="figureSm" c="upInk">{detail.extra}</Txt>}
                </View>
              </>
            );
            return !data.portfolioId ? <View key={t.id} style={style}>{row}</View> : (
              <Link key={t.id} href={{ pathname: '/tx/[id]', params: { id: t.id } }} asChild>
                <Pressable accessibilityRole="link" style={style}>{row}</Pressable>
              </Link>
            );
          })}
        </View>
      )}

      {products && (
        <View style={{ marginTop: 30, padding: 18, borderRadius: 20, backgroundColor: c.s1 }}>
          <Txt v="small" c="ink3">PRODUCTS AND MRR</Txt>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 12, marginTop: 6, flexWrap: 'wrap' }}>
            <Txt v="figure" style={{ fontSize: 28, lineHeight: 34 }}>{money(products.mrrCents)}</Txt>
            <Txt v="body" c="ink2">MRR · {money(products.arrCents)} a year</Txt>
          </View>
          {products.products.map((p) => (
            <View key={p.id} style={{ marginTop: 10, flexDirection: 'row', justifyContent: 'space-between' }}>
              <Txt v="body">{p.description}</Txt>
              <Txt v="figureSm" style={{ fontSize: 14 }}>{p.monthlyCents === null ? '—' : money(p.monthlyCents)}</Txt>
            </View>
          ))}
          {products.unknown > 0 && <Txt v="small" c="warn" style={{ marginTop: 8 }}>{products.unknown} in another currency left out until today’s rate loads.</Txt>}
        </View>
      )}

      {data.recurring.length > 0 && (
        <View style={{ marginTop: 26 }}>
          <Txt v="section" accessibilityRole="header">Every month</Txt>
          {data.recurring.map((r, i) => (
            <View key={r.id} style={{ minHeight: 56, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: i === data.recurring.length - 1 ? 0 : 1, borderBottomColor: c.line }}>
              <View style={{ flex: 1 }}>
                <Txt v="body" style={{ fontFamily: 'Manrope_600SemiBold' }}>{r.description}</Txt>
                <Txt v="small" c="ink2">{r.cadence === 'monthly' ? 'Monthly' : `${r.cadence[0].toUpperCase()}${r.cadence.slice(1)}, shown per month`} · next {shortDay(r.nextRunAt, data.now)}</Txt>
              </View>
              <Txt v="figureSm" style={{ fontSize: 14, color: r.kind === 'income' ? c.upInk : c.ink }}>{r.monthlyCents === null ? '—' : (r.kind === 'income' ? '+' : '−') + money(r.monthlyCents)}</Txt>
            </View>
          ))}
        </View>
      )}
    </>
  );
}
