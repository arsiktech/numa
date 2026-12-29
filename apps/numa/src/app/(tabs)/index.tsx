import { Link, router } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, View, useWindowDimensions, type DimensionValue } from 'react-native';

import type { CloudCurrency } from '@/cloud/api';
import { useSession } from '@/cloud/session';
import { formatMoney, formatPercent } from '@/domain/money';
import { compositionAt } from '@/data/composition';
import { homeMovementReport } from '@/data/homeMovers';
import { dayGroupOf, type DayGroup } from '@/data/day';
import { pointLabel, rangeWords, ranges, tickLabel, type Range } from '@/data/series';
import { useCloudHome, useDemoHome, type HomeModel } from '@/data/useHome';
import { usePrefs } from '@/state/prefs';
import { useTheme } from '@/theme/theme';
import { type as typeScale } from '@/theme/tokens';
import { CoachTip } from '@/ui/CoachTip';
import { FitLine, scaleType } from '@/ui/FitLine';
import { CompositionBar, type Lens } from '@/ui/CompositionBar';
import { CurrencyScope, useMoney } from '@/ui/money';
import { EarningsTeaser } from '@/earnings/EarningsTeaser';
import { MoneyMapTeaser } from '@/loans/MoneyMapTeaser';
import { LiquidBreakdown } from '@/ui/LiquidBreakdown';
import { MonthTeaser } from '@/ui/MonthTeaser';
import { useMovers } from '@/ui/MoversContext';
import { WIDE } from '@/ui/Nav';
import { usePanelOpen } from '@/ui/Panel';
import { BarButtons, PinnedScreen } from '@/ui/PinnedScreen';
import { NeedsYou } from '@/ui/NeedsYou';
import { Odometer } from '@/ui/Odometer';
import { ScrubChart } from '@/ui/ScrubChart';
import { choiceKeys } from '@/ui/keys';
import { Txt } from '@/ui/Txt';

const tabs: { lens: Lens; label: string }[] = [
  { lens: 'net', label: 'Net worth' },
  { lens: 'liquid', label: 'Liquid' },
  { lens: 'cash', label: 'Cash' },
];

const notes: Record<Lens, string | null> = {
  net: null,
  liquid: 'What you could have within a week, minus what you owe, except money a loan put into something you can’t sell within a week. Dimmed blocks can’t be sold within a week. Locked shares join when their lock-up ends; pledged coins join when the loan is repaid.',
  cash: 'Cash and stablecoins only.',
};

const COACH = 'home-scrub';

export default function HomeScreen() {
  const session = useSession();
  return session.kind === 'signedIn' ? <CloudHome /> : <DemoHome canSignIn={session.kind === 'demo' && session.canSignIn} />;
}

function DemoHome({ canSignIn }: { canSignIn: boolean }) {
  const [range, setRange] = useState<Range>('1D');
  return <HomeView model={useDemoHome(range)} range={range} setRange={setRange} canSignIn={canSignIn} />;
}

function CloudHome() {
  const [range, setRange] = useState<Range>('1D');
  return <HomeView model={useCloudHome(range)} range={range} setRange={setRange} canSignIn={false} />;
}

function Message({ title, body, action }: { title: string; body: string; action?: React.ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ marginTop: 28, padding: 20, borderRadius: 20, backgroundColor: c.s1, gap: 8, maxWidth: 560 }}>
      <Txt v="section" accessibilityRole="header">{title}</Txt>
      <Txt v="body" c="ink2">{body}</Txt>
      {action}
    </View>
  );
}

function Button({ label, onPress, busy }: { label: string; onPress: () => void; busy?: boolean }) {
  const { c } = useTheme();
  return (
    <Pressable onPress={onPress} disabled={busy} accessibilityRole="button" aria-busy={busy} style={{ marginTop: 8, alignSelf: 'flex-start', minHeight: 44, paddingHorizontal: 20, borderRadius: 999, backgroundColor: c.ink, justifyContent: 'center' }}>
      {busy ? <ActivityIndicator color={c.bg} /> : <Txt v="body" c="bg" style={{ fontFamily: 'Manrope_700Bold' }}>{label}</Txt>}
    </Pressable>
  );
}

function StartSpace({ create }: { create: (currency: CloudCurrency) => Promise<void> }) {
  const { c } = useTheme();
  const [currency, setCurrency] = useState<CloudCurrency>('EUR');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Message
      title="Set up your money"
      body="Pick the currency Numa adds everything up in. You can hold money in both."
      action={
        <View style={{ gap: 4 }}>
          <View style={{ flexDirection: 'row', gap: 4, padding: 4, borderRadius: 999, backgroundColor: c.s2, alignSelf: 'flex-start', marginTop: 6 }} accessibilityRole="radiogroup" accessibilityLabel="Portfolio currency">
            {(['EUR', 'USD'] as const).map((cur) => (
              <Pressable key={cur} onPress={() => setCurrency(cur)} {...choiceKeys(currency === cur)} accessibilityRole="radio" aria-checked={currency === cur} style={{ minWidth: 72, minHeight: 36, borderRadius: 999, alignItems: 'center', justifyContent: 'center', backgroundColor: currency === cur ? c.bg : 'transparent' }}>
                <Txt v="body" c={currency === cur ? 'ink' : 'ink3'} style={{ fontFamily: 'Manrope_700Bold' }}>{cur === 'EUR' ? '€ Euro' : '$ Dollar'}</Txt>
              </Pressable>
            ))}
          </View>
          {error && <Txt v="body" style={{ color: c.down }} accessibilityRole="alert">{error}</Txt>}
          <Button label="Start" busy={busy} onPress={async () => {
            setBusy(true); setError(null);
            try { await create(currency); } catch { setError('Couldn’t set this up. Try again.'); } finally { setBusy(false); }
          }} />
        </View>
      }
    />
  );
}

function LensTabs({ lens, setLens, wide, compact }: { lens: Lens; setLens: (l: Lens) => void; wide: boolean; compact?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', gap: wide ? 22 : compact ? 14 : 18 }} accessibilityRole="tablist" accessibilityLabel="Balance view">
      {tabs.map((t) => (
        <Pressable key={t.lens} onPress={() => setLens(t.lens)} {...choiceKeys(lens === t.lens)} accessibilityRole="tab" aria-selected={lens === t.lens} style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', opacity: pressed ? 0.72 : 1 })}>
          <Txt v="body" c={lens === t.lens ? 'ink' : 'ink3'} style={{ fontFamily: 'Manrope_600SemiBold' }} maxFontSizeMultiplier={compact ? 1.2 : 1.4} numberOfLines={1}>{t.label}</Txt>
        </Pressable>
      ))}
    </View>
  );
}

/** Holds the place of the total, the chart and the blocks, so the page doesn't jump when they load. */
function HomeSkeleton({ wide }: { wide: boolean }) {
  const { c } = useTheme();
  const block = (height: number, width: DimensionValue, marginTop: number, radius = 12) => <View style={{ height, width, marginTop, borderRadius: radius, backgroundColor: c.s2 }} />;
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel="Loading your money">
      {block(wide ? 80 : 60, wide ? 340 : 220, 4)}
      {block(22, 160, 16, 8)}
      {block(wide ? 280 : 190, '100%', 16)}
      {block(56, '100%', 28)}
      {block(120, '100%', 28)}
    </View>
  );
}

function HomeView({ model, range, setRange, canSignIn }: { model: HomeModel; range: Range; setRange: (r: Range) => void; canSignIn: boolean }) {
  const { width } = useWindowDimensions();
  const wide = width >= WIDE;
  const [lens, setLens] = useState<Lens>('net');
  const { set } = usePrefs();
  const demo = model.status === 'ready' && model.source === 'demo';
  const shell = (children: React.ReactNode) => (
    <PinnedScreen title="Home" nav={(compact) => <LensTabs lens={lens} setLens={setLens} wide={wide} compact={compact} />}
      buttons={(compact) => <BarButtons demo={demo} onDemo={canSignIn ? () => set('demo', false) : undefined} compact={compact} />}>
      {children}
    </PinnedScreen>
  );

  if (model.status === 'loading') {
    return shell(<HomeSkeleton wide={wide} />);
  }
  if (model.status === 'error') {
    return shell(<Message title="Can’t load your money" body={model.message} action={<Button label="Try again" onPress={model.retry} />} />);
  }
  if (model.status === 'needsSpace') {
    return shell(<StartSpace create={model.create} />);
  }
  return (
    <CurrencyScope currency={model.currency}>
      <Ready key={`${model.scope}:${model.currency}`} model={model} range={range} setRange={setRange} lens={lens} shell={shell} wide={wide} />
    </CurrencyScope>
  );
}

function Ready({ model, range, setRange, lens, shell, wide }: { model: Extract<HomeModel, { status: 'ready' }>; range: Range; setRange: (r: Range) => void; lens: Lens; shell: (children: React.ReactNode) => React.ReactNode; wide: boolean }) {
  const { c } = useTheme();
  const { width } = useWindowDimensions();
  const { mask, money, hidden } = useMoney();
  const movers = useMovers();
  const { seenTips, seeTip } = usePrefs();
  // A drag previews a date; letting go (or a tap) keeps it, by time, until "Back to today".
  const [preview, setPreview] = useState<number | null>(null);
  const [pinnedAt, setPinnedAt] = useState<number | null>(null);
  const { summary, points, currency } = model;
  const pinnedIdx = pinnedAt === null ? -1 : points.findIndex((p) => p.t === pinnedAt);
  const pinned = pinnedIdx >= 0 && pinnedIdx < points.length - 1 ? pinnedIdx : null;
  const scrub = preview ?? pinned;
  const unpin = () => { setPinnedAt(null); setPreview(null); };
  const coach = !seenTips.includes(COACH) && model.hasHistory && !model.empty;

  // Demo history scales with the lens. Real history is saved for net worth only, so the
  // chart stays on net worth and the figure shows the lens value today.
  const lensNow = lens === 'net' ? summary.netCents : lens === 'liquid' ? summary.liquidAfterDebtsCents : summary.cashCents;
  // Liquid after debts can be negative or tiny, so scaling the demo line by it would flip or flatten the chart: only Cash scales it.
  const chartFollowsLens = (model.source === 'demo' && lens !== 'liquid') || lens === 'net';
  const rawRatio = model.source === 'demo' && lens === 'cash' && summary.netCents !== 0 ? lensNow / summary.netCents : 1;
  const ratio = Number.isFinite(rawRatio) ? rawRatio : 1;
  const values = points.map((p) => Math.round(p.cents * ratio));
  values[values.length - 1] = model.source === 'demo' ? (lens === 'cash' ? lensNow : values[values.length - 1]) : summary.netCents;
  const idx = scrub ?? values.length - 1;
  const shown = scrub !== null || chartFollowsLens ? values[idx] : lensNow;
  const diff = values[idx] - values[0];
  const up = diff >= 0;
  const showChange = chartFollowsLens && model.hasHistory;
  const openMovers = () => {
    if (!model.available || !Number.isSafeInteger(diff)) return;
    movers.open({ currency, report: homeMovementReport({
      items: model.items, basis: model.movementBasis, headlineCents: diff, from: points[0].t,
      to: points[idx].t, now: model.now, range, lens, currency, fx: model.fx,
    }) });
    router.push('/movers');
  };
  // The blocks follow the finger too: the last point is today, so it shows the live split.
  const composition = useMemo(() => compositionAt(scrub !== null && idx < points.length - 1 ? points[idx] : null, summary, model.source), [scrub, idx, points, summary, model.source]);
  // A kept date with a saved split opens that date's details; otherwise the blocks open today's items.
  const keptPoint = preview === null && pinned !== null ? points[pinned] : null;
  const openDay = keptPoint?.parts && model.source === 'cloud'
    ? (group?: DayGroup) => router.push({ pathname: '/day/[t]', params: { t: String(keptPoint.t), ...(group ? { group } : {}) } })
    : undefined;

  const hero = wide ? typeScale.display : typeScale.hero;
  const centsStyle = Platform.OS === 'web' ? { ...typeScale.cents, fontSize: 32, lineHeight: 32 } : typeScale.cents;
  const abs = Math.abs(shown);
  const whole = (shown < 0 ? '−' : '') + formatMoney(abs - (abs % 100), currency);
  const cents = '.' + (abs % 100).toString().padStart(2, '0');

  const chartName = chartFollowsLens && lens === 'cash' ? 'Cash' : 'Net worth';
  const displayName = scrub !== null ? chartName : tabs.find(t => t.lens === lens)!.label;
  const heroBlock = (
    <View>
      {model.source === 'demo' && <Txt v="body" c="ink2" style={{ marginBottom: 8 }} maxFontSizeMultiplier={1.4}>Net worth, cash flow and what needs you, on every device.</Txt>}
      {model.available ? (
        <FitLine heading={`${displayName}, ${hidden ? 'amount hidden' : whole + cents}`}>
          {(k) => (
            <>
              <Odometer text={mask(whole)} style={{ ...scaleType(hero, k), color: c.ink, fontVariant: ['tabular-nums'] }} fast={scrub !== null} />
              <Odometer text={mask(cents)} style={{ ...scaleType(centsStyle, k), color: c.ink3, fontVariant: ['tabular-nums'] }} fast={scrub !== null} />
            </>
          )}
        </FitLine>
      ) : (
        <Txt style={{ ...hero, color: c.ink3 }} accessibilityLabel="Total unavailable">—</Txt>
      )}
      <View style={{ marginTop: 8, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        {!model.available ? (
          <Txt v="body" c="ink2">Totals need today’s exchange rate.</Txt>
        ) : showChange ? (
          <Pressable onPress={openMovers} accessibilityRole="button" hitSlop={8} accessibilityHint="Explains this change"
            style={{ minHeight: 44, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            {/* The total above keeps its size at every text setting; capped, this row stays smaller than the total it describes. */}
            <Txt v="figure" style={{ color: up ? c.upInk : c.down }} maxFontSizeMultiplier={1.4}>{mask((up ? '▲ ' : '▼ ') + formatMoney(Math.abs(diff), currency, { cents: true }) + (values[0] ? ' ' + formatPercent(diff / Math.abs(values[0])) : ''))}</Txt>
            {/* A picked date shows above the chart, by the point; here only the change since the start. */}
            {scrub === null && <Txt v="body" c="ink2" maxFontSizeMultiplier={1.4}>{rangeWords(range, points[0].t)}</Txt>}
            <Txt v="body" c="ink3" maxFontSizeMultiplier={1.4}>›</Txt>
          </Pressable>
        ) : (
          model.empty ? null : <Txt v="body" c="ink2">{lens !== 'net' && !chartFollowsLens ? 'Today' : 'History starts today'}</Txt>
        )}
        {preview === null && pinned !== null && (
          <Pressable onPress={unpin} accessibilityRole="button" accessibilityLabel="Back to today" hitSlop={8}
            style={{ minHeight: 28, paddingHorizontal: 10, borderRadius: 999, backgroundColor: c.s2, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Txt v="small" c="ink" style={{ fontFamily: 'Manrope_700Bold' }} maxFontSizeMultiplier={1.4}>Back to today</Txt>
            <Txt v="small" c="ink3" maxFontSizeMultiplier={1.4}>✕</Txt>
          </Pressable>
        )}
        {scrub === null && model.live && range === '1D' && model.available && (
          <View style={{ minHeight: 22, paddingHorizontal: 8, borderRadius: 999, backgroundColor: c.upBg, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: c.up }} />
            <Txt v="label" c="upInk" maxFontSizeMultiplier={1.3}>{model.source === 'demo' ? 'Sample data' : 'Live'}</Txt>
          </View>
        )}
      </View>
    </View>
  );

  const rangePills = (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: wide ? 'flex-end' : 'space-between', gap: 4 }} accessibilityRole="tablist" accessibilityLabel="History range">
      {ranges.map((r) => (
        <Pressable key={r} onPress={() => { setRange(r); unpin(); }} {...choiceKeys(range === r)} accessibilityRole="tab" aria-selected={range === r} style={({ pressed }) => ({ minWidth: 44, minHeight: 44, paddingHorizontal: 8, borderRadius: 999, alignItems: 'center', justifyContent: 'center', backgroundColor: range === r ? c.s2 : 'transparent', opacity: pressed ? 0.72 : 1 })}>
          <Txt v="small" c={range === r ? 'ink' : 'ink3'} style={{ fontFamily: 'Manrope_700Bold' }} maxFontSizeMultiplier={1.4}>{r}</Txt>
        </Pressable>
      ))}
    </View>
  );

  const chartHeight = wide ? 280 : 190;
  const showChart = model.available && !model.empty;
  const chart = showChart ? (
    <View style={{ marginHorizontal: wide ? 0 : -20 }}>
      <ScrubChart values={values} times={model.source === 'cloud' ? points.map((p) => p.t) : undefined} height={chartHeight} up={up} drawKey={range + (chartFollowsLens ? lens : 'net')} pinned={pinned}
        label={`${chartName} over time`} valueLabel={value => hidden ? 'amount hidden' : money(value, { cents: true })}
        labels={{ times: points.map((p) => p.t), at: (i) => pointLabel(points[i].t, range, model.now), tick: (t) => tickLabel(t, range) }}
        onPreview={(i) => { setPreview(i); if (i !== null && coach) seeTip(COACH); }}
        onPin={(i) => { setPreview(null); setPinnedAt(i >= points.length - 1 ? null : points[i].t); if (coach) seeTip(COACH); }} />
      {coach && <CoachTip title="Drag the line to go back in time" body="Let go to stay on that date, then tap a block to see what was in it." top={chartHeight * 0.45} availableHeight={chartHeight} width={wide ? 1000 : width} onDismiss={() => seeTip(COACH)} />}
    </View>
  ) : null;

  const blocks = model.empty ? (
    <Message title="Nothing tracked yet" body="Add a cash balance to see your net worth. Enter a sentence like “Bank balance 100”, press Send, check the draft, then press Save." action={model.source === 'cloud' ? <View style={{ gap: 6 }}>
      <Button label="Add your first account" onPress={() => router.push('/ask')} />
      <Link href="/import" asChild><Pressable accessibilityRole="link" style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }}><Txt v="body" style={{ fontFamily: 'Manrope_700Bold' }}>Or import a spreadsheet ›</Txt></Pressable></Link>
    </View> : undefined} />
  ) : model.available ? (
    <View>
      <CompositionBar {...composition} items={model.items} lens={lens} wide={wide} when={scrub !== null && idx < points.length - 1 ? pointLabel(points[idx].t, range, model.now) : undefined}
        onOpen={openDay ? (cat) => openDay(dayGroupOf(cat)) : undefined} />
      {notes[lens] ? <Txt v="body" c="ink2" style={{ fontSize: 13.5, marginTop: 10 }}>{notes[lens]}</Txt> : null}
      {summary.unknown.length > 0 && <Txt v="small" c="ink3" style={{ marginTop: 8 }}>{summary.unknown.length} without a value {summary.unknown.length === 1 ? 'is' : 'are'} left out.</Txt>}
      {lens === 'liquid' && <LiquidBreakdown summary={summary} pledged={model.pledged} invested={model.invested} />}
      {lens !== 'net' && !chartFollowsLens && <Txt v="small" c="ink3" style={{ marginTop: 6 }}>{tabs.find((t) => t.lens === lens)!.label}{lens === 'liquid' ? ' after debts' : ''} today: {money(lensNow)}. The chart shows net worth.</Txt>}
    </View>
  ) : null;

  const panelOpen = usePanelOpen();
  // Dragging the chart re-renders this screen on every move. These sections don't follow the finger.
  const teaser = useMemo(() => <MonthTeaser month={model.month} flow={model.flow} missing={model.monthMissing} />, [model.month, model.flow, model.monthMissing]);
  const cloudTeasers = model.source === 'cloud' && !model.empty;
  const moneyMap = useMemo(() => (cloudTeasers ? <MoneyMapTeaser /> : null), [cloudTeasers]);
  const earnings = useMemo(() => (cloudTeasers ? <EarningsTeaser style={wide ? undefined : { marginTop: 12 }} /> : null), [cloudTeasers, wide]);
  const needs = useMemo(() => <NeedsYou items={model.attention} readOnly={model.source === 'demo'} />, [model.attention, model.source]);

  if (wide) {
    return shell(
      <View style={{ gap: 20 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16 }}>
            {/* May shrink: beside an open panel the column is narrow, and the figure and its lines then fit it instead of running under the panel. */}
            <View style={{ flexShrink: 1, minWidth: 0 }}>{heroBlock}</View>
            {showChart && rangePills}
          </View>
          {chart}
          {/* Beside an open panel the page is narrower, so the two columns stack. */}
          <View style={{ flexDirection: panelOpen ? 'column' : 'row', gap: panelOpen ? 28 : 48, alignItems: panelOpen ? 'stretch' : 'flex-start', marginTop: 14 }}>
            <View style={{ flex: panelOpen ? undefined : 1.7, gap: 28 }}>{blocks}{moneyMap}{earnings}{teaser}</View>
            <View style={{ flex: panelOpen ? undefined : 1, minWidth: 320 }}>{needs}</View>
          </View>
      </View>,
    );
  }
  return shell(
    <>
      <View style={{ marginTop: 8 }}>{heroBlock}</View>
      {chart && <View style={{ marginTop: 12 }}>{chart}</View>}
      {showChart && <View style={{ marginTop: 6, marginHorizontal: -6 }}>{rangePills}</View>}
      <View style={{ marginTop: 28 }}>{blocks}</View>
      {moneyMap && <View style={{ marginTop: 20 }}>{moneyMap}</View>}
      {earnings}
      <View style={{ marginTop: 28 }}>{teaser}</View>
      <View style={{ marginTop: 30 }}>{needs}</View>
    </>,
  );
}
