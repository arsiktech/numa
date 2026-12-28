import * as Haptics from 'expo-haptics';
import { useEffect, useId, useMemo, useState } from 'react';
import { Platform, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { Easing, useAnimatedProps, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Circle, ClipPath, Defs, Line, Path, Rect } from 'react-native-svg';

import { changeLabel } from '@/data/series';

import { useTheme } from '@/theme/theme';
import { curves, duration } from '@/theme/tokens';
import { Txt } from './Txt';

const AnimatedPath = Animated.createAnimatedComponent(Path);

export type ChartSeries = {
  id: string;
  label: string;
  values: number[];
  color: string;
  /** Balance series share the primary Y scale; flow series use a secondary scale when combined with balance series. */
  scaleGroup?: 'balance' | 'flow';
  dashed?: boolean;
};

type Props = {
  values: number[];
  /** Optional multi-line trajectory series; when provided and non-empty, renders all active series over the shared time axis. */
  series?: ChartSeries[];
  /** Optional timestamps, so uneven saved points sit at their real dates. */
  times?: number[];
  height: number;
  up: boolean;
  drawKey: string;
  /** The point kept after the finger lifts, or null for today. */
  pinned: number | null;
  /** Called while dragging or hovering, and with null when that ends. */
  onPreview: (index: number | null) => void;
  /** Called when a drag ends or the line is tapped, to keep that point. */
  onPin: (index: number) => void;
  /** Words for the point under the finger and for the time axis, shown only while scrubbing. */
  labels?: { times: number[]; at: (index: number) => string; tick: (t: number) => string };
  /** What a screen reader calls the chart; the hint already says how to move the date. */
  label?: string;
};

/**
 * Touch feel, as in a dial: a light tick each time the finger reaches another point (at most every
 * 35 ms), and a soft tap when a date is kept. Phones only; one chart is scrubbed at a time.
 */
const feel = (() => {
  let last = -1, at = 0;
  const on = Platform.OS !== 'web';
  return {
    tick(i: number) {
      if (!on || i === last) return;
      last = i;
      const now = Date.now();
      if (now - at < 35) return;
      at = now;
      void Haptics.selectionAsync().catch(() => undefined);
    },
    keep() { if (on) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined); },
    reset() { last = -1; },
  };
})();

// Room above the line for the date under the finger, and below it for the time axis.
const TOP = 26;
const BOTTOM = 24;
const PAD = 14;

/** True when focus came from the keyboard. A tap or a click also focuses the chart, and must not draw the ring. */
const keyboardFocus = (target: unknown) => {
  const el = target as { matches?: (selector: string) => boolean } | null;
  try { return el?.matches ? el.matches(':focus-visible') : true; } catch { return true; }
};

type BuiltLine = {
  id: string;
  color: string;
  dashed: boolean;
  d: string;
  length: number;
  pts: readonly (readonly [number, number])[];
  baseY: number;
  min: number;
  max: number;
  startVal: number;
  yOf: (v: number) => number;
};

/**
 * Interactive single-line or multi-line trajectory chart. Drag (or hover on web) to read earlier
 * days; tapping keeps that date so the details below stay pinned to it.
 */
export function ScrubChart({
  values,
  series,
  times,
  height,
  up,
  drawKey,
  pinned,
  onPreview,
  onPin,
  labels,
  label = 'Net Worth trajectory over time',
}: Props) {
  const clipId = useId().replace(/[^a-zA-Z0-9]/g, '');
  const { c } = useTheme();
  const reduce = useReducedMotion();
  const [width, setWidth] = useState(0);
  const [preview, setPreview] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);

  const activeSeries = useMemo<ChartSeries[]>(() => {
    if (series && series.length > 0) return series;
    return [{ id: 'primary', label, values, color: up ? c.up : c.down, scaleGroup: 'balance' }];
  }, [series, label, values, up, c.up, c.down]);

  const n = activeSeries[0]?.values.length ?? 0;
  const scrub = preview ?? (pinned !== null && pinned < n ? pinned : null);
  const multi = activeSeries.length > 1;

  const geo = useMemo(() => {
    if (!width || n < 2) return null;
    const t0 = times?.[0] ?? 0;
    const span = times && times.length === n ? times[n - 1] - t0 : 0;
    const frac = (i: number) => (times && times.length === n && span > 0 ? (times[i] - t0) / span : i / (n - 1));
    const x = (i: number) => frac(i) * (width - PAD);

    const hasBalance = activeSeries.some((s) => (s.scaleGroup ?? 'balance') === 'balance');
    const hasFlow = activeSeries.some((s) => s.scaleGroup === 'flow');
    const dualScale = hasBalance && hasFlow;

    const boundsOf = (list: ChartSeries[], floorZero: boolean) => {
      let min = Infinity;
      let max = -Infinity;
      for (const s of list) {
        for (const v of s.values) {
          if (v < min) min = v;
          if (v > max) max = v;
        }
      }
      if (floorZero) min = Math.min(0, min);
      if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1 };
      if (multi && !floorZero && max > min) {
        const pad = (max - min) * 0.06;
        return { min: min - pad, max: max + pad };
      }
      return { min, max };
    };

    const balanceBounds = boundsOf(
      dualScale ? activeSeries.filter((s) => (s.scaleGroup ?? 'balance') === 'balance') : activeSeries,
      false,
    );
    const flowBounds = dualScale
      ? boundsOf(activeSeries.filter((s) => s.scaleGroup === 'flow'), true)
      : balanceBounds;

    const plotH = Math.max(1, height - TOP - BOTTOM);
    const makeY = (min: number, max: number, topPad: number, spanH: number) => (v: number) =>
      topPad + (max > min ? 1 - (v - min) / (max - min) : 0.5) * spanH;

    const lines: BuiltLine[] = activeSeries.map((s) => {
      const isSecondaryFlow = dualScale && s.scaleGroup === 'flow';
      const bounds = isSecondaryFlow ? flowBounds : balanceBounds;
      const yOf = isSecondaryFlow
        ? makeY(bounds.min, bounds.max, TOP + plotH * 0.24, plotH * 0.76)
        : makeY(bounds.min, bounds.max, TOP, plotH);
      const pts = s.values.map((v, i) => [x(i), yOf(v)] as const);
      let length = 0;
      for (let i = 1; i < pts.length; i++) {
        length += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      }
      const d = pts.map(([px, py], i) => (i ? 'L' : 'M') + px.toFixed(1) + ' ' + py.toFixed(1)).join(' ');
      return {
        id: s.id,
        color: s.color,
        dashed: Boolean(s.dashed ?? isSecondaryFlow),
        d,
        length,
        pts,
        baseY: yOf(s.values[0]),
        min: bounds.min,
        max: bounds.max,
        startVal: s.values[0],
        yOf,
      };
    });

    return { x, frac, lines, primary: lines[0] };
  }, [activeSeries, multi, times, width, height, n]);

  const progress = useSharedValue(reduce ? 1 : 0);
  useEffect(() => {
    if (reduce || multi) { progress.value = 1; return; }
    progress.value = 0;
    progress.value = withTiming(1, { duration: duration.draw, easing: Easing.bezier(...curves.draw) });
  }, [drawKey, reduce, multi, progress]);
  const len = geo?.primary?.length ?? 1;
  const animatedProps = useAnimatedProps(() => ({ strokeDashoffset: (1 - progress.value) * len }));

  const indexAt = (px: number) => {
    const f = Math.max(0, Math.min(1, px / Math.max(1, width - PAD)));
    if (!geo || !times || times.length !== n) return Math.round(f * (n - 1));
    let best = 0;
    for (let i = 1; i < n; i++) if (Math.abs(geo.frac(i) - f) < Math.abs(geo.frac(best) - f)) best = i;
    return best;
  };
  const keep = (i: number) => { feel.keep(); onPin(i); };
  const move = (px: number) => { const i = indexAt(px); feel.tick(i); setPreview(i); onPreview(i); };
  const clear = () => { setPreview(null); onPreview(null); };
  // Only a sideways drag scrubs; a vertical swipe that starts on the chart scrolls the page.
  const pan = Gesture.Pan().activeOffsetX([-6, 6]).failOffsetY([-10, 10]).runOnJS(true)
    .onStart((e) => move(e.x)).onUpdate((e) => move(e.x))
    .onEnd((e, ok) => { if (ok) keep(indexAt(e.x)); })
    .onFinalize(() => { feel.reset(); clear(); });
  const tap = Gesture.Tap().runOnJS(true).onEnd((e, ok) => { if (ok) keep(indexAt(e.x)); });
  const hover = Gesture.Hover().runOnJS(true).onUpdate((e) => move(e.x)).onEnd(clear);
  const gesture = Gesture.Simultaneous(Gesture.Exclusive(pan, tap), hover);

  const step = (by: number) => { if (n < 2) return; keep(Math.max(0, Math.min(n - 1, (scrub ?? n - 1) + by))); };
  const sx = geo && scrub !== null ? geo.x(scrub) : 0;

  // Value axis ticks for single-line scrub (multi-line displays exact per-series figures in the readout strip).
  const valueTicks = geo && scrub !== null && !multi
    ? [geo.primary.max, geo.primary.startVal, geo.primary.min]
        .map((v) => ({ y: geo.primary.yOf(v), text: changeLabel(v, geo.primary.startVal) }))
        .filter((t, i, all) => t.text !== null && all.findIndex((o) => Math.abs(o.y - t.y) < 16) === i)
    : [];
  const timeTicks = geo && labels && (scrub !== null || multi)
    ? [0.08, 0.3, 0.5, 0.72, 0.92].map((f) => {
        const i = indexAt(f * (width - PAD));
        return { x: f * (width - PAD), text: labels.tick(labels.times[i] ?? labels.times[0]) };
      }).filter((t, i, all) => all.findIndex((o) => o.text === t.text) === i)
    : [];

  return (
    <GestureDetector gesture={gesture}>
      <View
        testID="scrub-chart"
        style={{ height, borderRadius: 10, ...(focused ? { borderWidth: 2, borderColor: c.ink } : {}) }}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityHint="Left and right move the date"
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(event) => step(event.nativeEvent.actionName === 'increment' ? 1 : -1)}
        {...(Platform.OS === 'web'
          ? {
              tabIndex: 0,
              onFocus: (event: { target?: unknown }) => setFocused(keyboardFocus(event.target)),
              onBlur: () => setFocused(false),
              onKeyDown: (event: { key?: string; nativeEvent?: { key?: string }; preventDefault?: () => void }) => {
                const key = event.key ?? event.nativeEvent?.key;
                if (key !== 'ArrowLeft' && key !== 'ArrowRight') return;
                event.preventDefault?.();
                setFocused(true);
                step(key === 'ArrowRight' ? 1 : -1);
              },
            }
          : {})}
      >
        {geo && (
          <Svg width={width} height={height}>
            <Defs>
              <ClipPath id={`${clipId}past`}><Rect x={0} y={0} width={Math.max(0, sx)} height={height} /></ClipPath>
              <ClipPath id={`${clipId}after`}><Rect x={sx} y={0} width={Math.max(0, width - sx)} height={height} /></ClipPath>
            </Defs>
            <Line x1={0} x2={width} y1={geo.primary.baseY} y2={geo.primary.baseY} stroke={c.line2} strokeWidth={1} strokeDasharray="2 5" />
            {scrub !== null && (
              <Line x1={sx} x2={sx} y1={TOP - 6} y2={height - BOTTOM + 2} stroke={c.line2} strokeWidth={1} strokeDasharray="3 4" />
            )}

            {scrub === null ? (
              multi ? (
                <>
                  {geo.lines.map((line) => {
                    const lastPt = line.pts[line.pts.length - 1];
                    return (
                      <ReactFragmentLike key={line.id}>
                        <Path
                          d={line.d}
                          fill="none"
                          stroke={line.color}
                          strokeWidth={line.dashed ? 2 : 2.25}
                          strokeLinejoin="round"
                          strokeLinecap="round"
                          strokeDasharray={line.dashed ? '5 4' : undefined}
                        />
                        <Circle cx={lastPt[0]} cy={lastPt[1]} r={7} fill={line.color} opacity={0.18} />
                        <Circle cx={lastPt[0]} cy={lastPt[1]} r={3.5} fill={line.color} />
                      </ReactFragmentLike>
                    );
                  })}
                </>
              ) : (
                <>
                  <Path d={geo.primary.d} fill="none" stroke={c.line2} strokeWidth={2} strokeLinejoin="round" />
                  <AnimatedPath
                    d={geo.primary.d}
                    fill="none"
                    stroke={geo.primary.color}
                    strokeWidth={2.25}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    strokeDasharray={[len, len]}
                    animatedProps={animatedProps}
                  />
                  <Circle cx={geo.primary.pts[n - 1][0]} cy={geo.primary.pts[n - 1][1]} r={9} fill={geo.primary.color} opacity={0.18} />
                  <Circle cx={geo.primary.pts[n - 1][0]} cy={geo.primary.pts[n - 1][1]} r={4} fill={geo.primary.color} />
                </>
              )
            ) : (
              <>
                {geo.lines.map((line) => {
                  const pt = line.pts[scrub];
                  return (
                    <ReactFragmentLike key={line.id}>
                      <Path
                        d={line.d}
                        fill="none"
                        stroke={line.color}
                        strokeWidth={line.dashed ? 2 : 2.5}
                        strokeLinejoin="round"
                        strokeLinecap="round"
                        strokeDasharray={line.dashed ? '5 4' : undefined}
                        clipPath={`url(#${clipId}past)`}
                      />
                      <Path
                        d={line.d}
                        fill="none"
                        stroke={multi ? line.color : c.line2}
                        strokeOpacity={multi ? 0.28 : 1}
                        strokeWidth={2}
                        strokeLinejoin="round"
                        strokeLinecap="round"
                        strokeDasharray={line.dashed ? '5 4' : undefined}
                        clipPath={`url(#${clipId}after)`}
                      />
                      <Circle cx={pt[0]} cy={pt[1]} r={multi ? 9 : 15} fill={multi ? line.color : c.ink} opacity={0.14} />
                      <Circle cx={pt[0]} cy={pt[1]} r={multi ? 4.5 : 5.5} fill={line.color} />
                    </ReactFragmentLike>
                  );
                })}
              </>
            )}
          </Svg>
        )}
        {geo && scrub !== null && labels && (
          <View pointerEvents="none" style={{ position: 'absolute', top: 2, left: Math.max(0, Math.min(width - 150, sx - 75)), width: 150, alignItems: 'center' }}>
            <Txt v="small" c="ink3" numberOfLines={1} style={{ fontSize: 12.5 }}>{labels.at(scrub)}</Txt>
          </View>
        )}
        {valueTicks.map((t) => (
          <View key={t.text} pointerEvents="none" style={{ position: 'absolute', right: 6, top: t.y - 18 }}>
            <Txt v="figureSm" c="ink3" style={{ fontSize: 11 }}>{t.text}</Txt>
          </View>
        ))}
        {timeTicks.map((t) => (
          <View key={t.text} pointerEvents="none" style={{ position: 'absolute', bottom: 2, left: Math.max(0, Math.min(width - 80, t.x - 40)), width: 80, alignItems: 'center' }}>
            <Txt v="small" c="ink3" numberOfLines={1} style={{ fontSize: 11.5 }}>{t.text}</Txt>
          </View>
        ))}
      </View>
    </GestureDetector>
  );
}

function ReactFragmentLike({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
