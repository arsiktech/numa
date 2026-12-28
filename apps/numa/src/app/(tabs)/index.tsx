import { Link, router } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, View, useWindowDimensions, type DimensionValue } from 'react-native';

import type { CloudCurrency } from '@/cloud/api';
import { useSession } from '@/cloud/session';
import { formatMoney, formatPercent } from '@/domain/money';
import { compositionAt } from '@/data/composition';
import { buildExpenseCategories } from '@/data/expenseCategories';
import { homeMovementReport } from '@/data/homeMovers';
import { dayGroupOf, type DayGroup } from '@/data/day';
import { pointLabel, rangeWords, ranges, tickLabel, type Range } from '@/data/series';
import {
  buildTrajectory,
  DEFAULT_TRAJECTORY_VISIBILITY,
  toggleTrajectoryMetric,
  TRAJECTORY_METRICS,
  type TrajectoryMetricId,
  type TrajectoryVisibility,
} from '@/data/trajectory';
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
import { ExpenseCategories } from '@/ui/ExpenseCategories';
import { LiquidBreakdown } from '@/ui/LiquidBreakdown';
import { MonthTeaser } from '@/ui/MonthTeaser';
import { useMovers } from '@/ui/MoversContext';
import { WIDE } from '@/ui/Nav';
import { usePanelOpen } from '@/ui/Panel';
import { BarButtons, PinnedScreen } from '@/ui/PinnedScreen';
import { NeedsYou } from '@/ui/NeedsYou';
import { Odometer } from '@/ui/Odometer';
import { ScrubChart, type ChartSeries } from '@/ui/ScrubChart';
import { arrowProps } from '@/ui/keys';
import { Txt } from '@/ui/Txt';

const tabs: { lens: Lens; label: string }[] = [
  { lens: 'net', label: 'Net Worth' },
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
  const [range, setRange] = useState<Range>('1M');
  return <HomeView model={useDemoHome(range)} range={range} setRange={setRange} canSignIn={canSignIn} />;
}

function CloudHome() {
  const [range, setRange] = useState<Range>('1M');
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
          <View style={{ flexDirection: 'row', gap: 4, padding: 4, borderRadius: 999, backgroundColor: c.s2, alignSelf: 'flex-start', marginTop: 6 }} accessibilityRole="radiogroup">
            {(['EUR', 'USD'] as const).map((cur) => (
              <Pressable key={cur} onPress={() => setCurrency(cur)} accessibilityRole="radio" aria-checked={currency === cur} style={{ minWidth: 72, minHeight: 36, borderRadius: 999, alignItems: 'center', justifyContent: 'center', backgroundColor: currency === cur ? c.bg : 'transparent' }}>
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
    <View style={{ flexDirection: 'row', gap: wide ? 22 : compact ? 14 : 18 }} accessibilityRole="tablist">
      {tabs.map((t) => (
        <Pressable key={t.lens} onPress={() => setLens(t.lens)} {...arrowProps(tabs.map((item) => item.lens), lens, setLens)} accessibilityRole="tab" aria-selected={lens === t.lens} style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', opacity: pressed ? 0.72 : 1 })}>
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
    <PinnedScreen nav={(compact) => <LensTabs lens={lens} setLens={setLens} wide={wide} compact={compact} />}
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
  const { mask, money } = useMoney();
  const movers = useMovers();
  const { seenTips, seeTip } = usePrefs();
  // A drag previews a date; letting go (or a tap) keeps it, by time, until "Back to today".
  const [preview, setPreview] = useState<number | null>(null);
  const [pinnedAt, setPinnedAt] = useState<number | null>(null);
  const [visibleMetrics, setVisibleMetrics] = useState<TrajectoryVisibility>(DEFAULT_TRAJECTORY_VISIBILITY);
  const { summary, points, currency } = model;

  const trajectoryResult = useMemo(
    () => buildTrajectory({
      points,
      history: model.history,
      summary,
      transactions: model.transactions,
      currency,
      fx: model.fx,
      range,
      now: model.now,
    }),
    [points, model.history, summary, model.transactions, currency, model.fx, range, model.now],
  );
  const trajectory = trajectoryResult.points;

  const expenseBreakdown = useMemo(
    () => buildExpenseCategories({
      transactions: model.transactions,
      categories: model.categories,
      accounts: model.accounts,
      currency,
      fx: model.fx,
      now: model.now,
    }),
    [model.transactions, model.categories, model.accounts, currency, model.fx, model.now],
  );

  const pinnedIdx = pinnedAt === null ? -1 : trajectory.findIndex((p) => p.t === pinnedAt);
  const pinned = pinnedIdx >= 0 && pinnedIdx < trajectory.length - 1 ? pinnedIdx : null;
  const scrub = preview !== null && preview < trajectory.length ? preview : pinned;
  const unpin = () => { setPinnedAt(null); setPreview(null); };
  const coach = !seenTips.includes(COACH) && model.hasHistory && !model.empty;

  const metricColor: Record<TrajectoryMetricId, string> = {
    netWorth: c.up,
    liquidNetWorth: c.catBlue,
    liabilities: c.down,
    expenses: c.warn,
    income: c.catViolet,
  };

  // The trajectory chart and its Total Net Worth metric always represent true Total Net Worth
  // (never scaled down to Cash or Liquid), while the hero shows today's selected lens at rest.
  const lensNow = lens === 'net' ? summary.netCents : lens === 'liquid' ? summary.liquidAfterDebtsCents : summary.cashCents;
  const chartFollowsLens = lens === 'net';
  const values = trajectory.map((p) => p.netWorth);
  const idx = scrub ?? values.length - 1;
  const shown = scrub !== null || chartFollowsLens ? values[idx] : lensNow;
  const diff = values[idx] - values[0];
  const up = diff >= 0;
  const showChange = chartFollowsLens && model.hasHistory;

  const isMetricAvailable = (id: TrajectoryMetricId) => {
    if (id === 'expenses') return model.flowReady && trajectoryResult.unconvertedExpenses === 0;
    if (id === 'income') return model.flowReady && trajectoryResult.unconvertedIncome === 0;
    return true;
  };
  const activeMetricDefs = TRAJECTORY_METRICS.filter((m) => visibleMetrics[m.id]);
  const plottableMetricDefs = activeMetricDefs.filter((m) => isMetricAvailable(m.id));
  const chartSeries: ChartSeries[] = (plottableMetricDefs.length > 0 ? plottableMetricDefs : [TRAJECTORY_METRICS[0]]).map((m) => ({
    id: m.id,
    label: m.label,
    values: m.id === 'netWorth' ? values : trajectory.map((p) => p[m.id]),
    color: m.id === 'netWorth' && plottableMetricDefs.length <= 1 ? (up ? c.up : c.down) : metricColor[m.id],
    scaleGroup: m.group,
  }));
  const hasDualScale = plottableMetricDefs.some((m) => m.group === 'balance') && plottableMetricDefs.some((m) => m.group === 'flow');
  const activePoint = trajectory[idx] ?? trajectory[trajectory.length - 1];
  const flowUnavailableReason = (() => {
    const wantsExp = visibleMetrics.expenses;
    const wantsInc = visibleMetrics.income;
    if (!wantsExp && !wantsInc) return null;
    if (!model.flowReady) return 'Loading full transaction history for this range…';
    const unconverted = (wantsExp ? trajectoryResult.unconvertedExpenses : 0) + (wantsInc ? trajectoryResult.unconvertedIncome : 0);
    if (unconverted > 0) return `${unconverted} ${unconverted === 1 ? 'transaction' : 'transactions'} in another currency need today’s exchange rate.`;
    return null;
  })();
  const chartLabel = activeMetricDefs.length === 1
    ? `${activeMetricDefs[0].label} over time`
    : `${activeMetricDefs.map((m) => m.label).join(', ')} over time`;

  const openMovers = () => {
    if (!model.available || !Number.isSafeInteger(diff)) return;
    movers.open({ currency, report: homeMovementReport({
      items: model.items, basis: model.movementBasis, headlineCents: diff, from: trajectory[0].t,
      to: trajectory[idx].t, now: model.now, range, lens, currency, fx: model.fx,
    }) });
    router.push('/movers');
  };
  // The blocks follow the finger too: the last point is today, so it shows the live split.
  const composition = useMemo(() => {
    const point = scrub !== null && idx < trajectory.length - 1
      ? { t: trajectory[idx].t, cents: trajectory[idx].netWorth, parts: trajectory[idx].parts }
      : null;
    return compositionAt(point, summary, model.source);
  }, [scrub, idx, trajectory, summary, model.source]);
  // Only a real saved snapshot opens `/day/[t]`; carried-forward days never link to a missing snapshot page.
  const keptPoint = preview === null && pinned !== null ? trajectory[pinned] : null;
  const openDay = keptPoint?.savedSnapshotAt !== undefined && model.source === 'cloud'
    ? (group?: DayGroup) => router.push({ pathname: '/day/[t]', params: { t: String(keptPoint.savedSnapshotAt), ...(group ? { group } : {}) } })
    : undefined;

  const hero = wide ? typeScale.display : typeScale.hero;
  const centsStyle = Platform.OS === 'web' ? { ...typeScale.cents, fontSize: 32, lineHeight: 32 } : typeScale.cents;
  const abs = Math.abs(shown);
  const whole = (shown < 0 ? '−' : '') + formatMoney(abs - (abs % 100), currency);
  const cents = '.' + (abs % 100).toString().padStart(2, '0');

  const heroBlock = (
    <View>
      {model.source === 'demo' && <Txt v="body" c="ink2" style={{ marginBottom: 8 }} maxFontSizeMultiplier={1.4}>Net Worth, cash flow and what needs you, on every device.</Txt>}
      {model.available ? (
        <FitLine>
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
            {scrub === null && <Txt v="body" c="ink2" maxFontSizeMultiplier={1.4}>{rangeWords(range, trajectory[0].t)}</Txt>}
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
        {scrub === null && model.live && model.available && (
          <View style={{ minHeight: 22, paddingHorizontal: 8, borderRadius: 999, backgroundColor: c.upBg, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: c.up }} />
            <Txt v="label" c="upInk" maxFontSizeMultiplier={1.3}>{model.source === 'demo' ? 'Sample data' : 'Live'}</Txt>
          </View>
        )}
      </View>
    </View>
  );

  const rangePills = (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: wide ? 'flex-end' : 'space-between', gap: 4 }} accessibilityRole="tablist">
      {ranges.map((r) => (
        <Pressable key={r} onPress={() => { setRange(r); unpin(); }} {...arrowProps(ranges, range, (next) => { setRange(next); unpin(); })} accessibilityRole="tab" aria-selected={range === r} style={({ pressed }) => ({ minWidth: 44, minHeight: 44, paddingHorizontal: 8, borderRadius: 999, alignItems: 'center', justifyContent: 'center', backgroundColor: range === r ? c.s2 : 'transparent', opacity: pressed ? 0.72 : 1 })}>
          <Txt v="small" c={range === r ? 'ink' : 'ink3'} style={{ fontFamily: 'Manrope_700Bold' }} maxFontSizeMultiplier={1.4}>{r}</Txt>
        </Pressable>
      ))}
    </View>
  );

  const chartHeight = wide ? 264 : 172;
  const showChart = model.available && !model.empty;
  const metricToggles = (
    <View
      testID="trajectory-metric-toggles"
      style={{ flexDirection: 'row', flexWrap: 'wrap', gap: wide ? 8 : 6, marginBottom: 6 }}
      accessibilityLabel="Chart metrics"
    >
      {TRAJECTORY_METRICS.map((m) => {
        const on = visibleMetrics[m.id];
        const color = metricColor[m.id];
        const val = activePoint ? (m.id === 'netWorth' ? values[idx] : activePoint[m.id]) : null;
        return (
          <Pressable
            key={m.id}
            testID={`metric-toggle-${m.id}`}
            onPress={() => setVisibleMetrics((cur) => toggleTrajectoryMetric(cur, m.id))}
            accessibilityRole="switch"
            aria-checked={on}
            accessibilityLabel={`${m.label}, ${on ? 'shown' : 'hidden'}`}
            style={({ pressed }) => ({
              minHeight: wide ? 36 : 32,
              paddingHorizontal: wide ? 12 : 10,
              paddingVertical: wide ? 6 : 5,
              borderRadius: 999,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              backgroundColor: on ? c.s2 : c.s1,
              borderWidth: 1,
              borderColor: on ? color : c.line,
              opacity: pressed ? 0.72 : 1,
            })}
          >
            <View
              style={{
                width: 8,
                height: 8,
                borderRadius: 4,
                backgroundColor: color,
                opacity: on ? 1 : 0.4,
              }}
            />
            <Txt
              v="small"
              c={on ? 'ink' : 'ink3'}
              style={{ fontFamily: on ? 'Manrope_700Bold' : 'Manrope_600SemiBold' }}
              maxFontSizeMultiplier={1.3}
            >
              {m.label}
            </Txt>
            {on && val !== null && (
              <Txt v="figureSm" c="ink2" style={{ fontSize: 12 }} maxFontSizeMultiplier={1.2}>
                {isMetricAvailable(m.id) ? money(val) : '—'}
              </Txt>
            )}
          </Pressable>
        );
      })}
    </View>
  );

  const chart = showChart ? (
    <View style={{ gap: 4 }}>
      {metricToggles}
      {flowUnavailableReason && (
        <Txt v="small" c="warn" style={{ marginBottom: 2 }}>{flowUnavailableReason}</Txt>
      )}
      {(activeMetricDefs.length > 1 || scrub !== null) && activePoint && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 2 }}>
          <Txt v="small" c="ink3">
            {scrub !== null ? pointLabel(activePoint.t, range, model.now) : `Day-by-day · ${rangeWords(range, trajectory[0].t)}`}
          </Txt>
          {hasDualScale && (
            <Txt v="small" c="ink3" style={{ fontSize: 11.5 }}>
              Solid: balances · Dashed: cumulative flow (separate scale)
            </Txt>
          )}
        </View>
      )}
      <View style={{ marginHorizontal: wide ? 0 : -12 }}>
        <ScrubChart
          values={values}
          series={chartSeries}
          times={trajectory.map((p) => p.t)}
          height={chartHeight}
          up={up}
          drawKey={range}
          pinned={pinned}
          label={chartLabel}
          labels={{
            times: trajectory.map((p) => p.t),
            at: (i) => pointLabel(trajectory[i].t, range, model.now),
            tick: (t) => tickLabel(t, range),
          }}
          onPreview={(i) => { setPreview(i); if (i !== null && coach) seeTip(COACH); }}
          onPin={(i) => { setPreview(null); setPinnedAt(i >= trajectory.length - 1 ? null : trajectory[i].t); if (coach) seeTip(COACH); }}
        />
        {coach && <CoachTip title="Drag the line to go back in time" body="Let go to stay on that date, then tap a block to see what was in it." top={chartHeight * 0.45} availableHeight={chartHeight} width={wide ? 1000 : width} onDismiss={() => seeTip(COACH)} />}
      </View>
    </View>
  ) : null;

  const blocks = model.empty ? (
    <Message title="Nothing tracked yet" body="Add a cash balance to see your net worth. Enter a sentence like “Bank balance 100”, press Send, check the draft, then press Save." action={model.source === 'cloud' ? <View style={{ gap: 6 }}>
      <Button label="Add your first account" onPress={() => router.push('/ask')} />
      <Link href="/import" asChild><Pressable accessibilityRole="link" style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }}><Txt v="body" style={{ fontFamily: 'Manrope_700Bold' }}>Or import a spreadsheet ›</Txt></Pressable></Link>
    </View> : undefined} />
  ) : model.available ? (
    <View>
      <CompositionBar {...composition} items={model.items} lens={lens} wide={wide} when={scrub !== null && idx < trajectory.length - 1 ? pointLabel(trajectory[idx].t, range, model.now) : undefined}
        onOpen={openDay ? (cat) => openDay(dayGroupOf(cat)) : undefined} />
      {notes[lens] ? <Txt v="body" c="ink2" style={{ fontSize: 13.5, marginTop: 10 }}>{notes[lens]}</Txt> : null}
      {summary.unknown.length > 0 && <Txt v="small" c="ink3" style={{ marginTop: 8 }}>{summary.unknown.length} without a value {summary.unknown.length === 1 ? 'is' : 'are'} left out.</Txt>}
      {lens === 'liquid' && <LiquidBreakdown summary={summary} pledged={model.pledged} invested={model.invested} />}
      {lens !== 'net' && !chartFollowsLens && <Txt v="small" c="ink3" style={{ marginTop: 6 }}>{tabs.find((t) => t.lens === lens)!.label}{lens === 'liquid' ? ' after debts' : ''} today: {money(lensNow)}. The chart shows Net Worth.</Txt>}
    </View>
  ) : null;

  const panelOpen = usePanelOpen();
  // Dragging the chart re-renders this screen on every move. These sections don't follow the finger.
  const expensesSection = useMemo(
    () => (!model.empty && model.available ? <ExpenseCategories breakdown={expenseBreakdown} wide={wide} /> : null),
    [model.empty, model.available, expenseBreakdown, wide],
  );
  const teaser = useMemo(() => <MonthTeaser month={model.month} flow={model.flow} />, [model.month, model.flow]);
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
            <View style={{ flex: panelOpen ? undefined : 1.7, gap: 28 }}>{expensesSection}{blocks}{moneyMap}{earnings}{teaser}</View>
            <View style={{ flex: panelOpen ? undefined : 1, minWidth: 320 }}>{needs}</View>
          </View>
      </View>,
    );
  }
  return shell(
    <View style={{ paddingBottom: 112 }}>
      <View style={{ marginTop: 8 }}>{heroBlock}</View>
      {chart && <View style={{ marginTop: 12 }}>{chart}</View>}
      {showChart && <View style={{ marginTop: 6, marginHorizontal: -6 }}>{rangePills}</View>}
      {expensesSection && <View style={{ marginTop: 22 }}>{expensesSection}</View>}
      <View style={{ marginTop: 28 }}>{blocks}</View>
      {moneyMap && <View style={{ marginTop: 20 }}>{moneyMap}</View>}
      {earnings}
      <View style={{ marginTop: 28 }}>{teaser}</View>
      <View style={{ marginTop: 30 }}>{needs}</View>
    </View>,
  );
}
