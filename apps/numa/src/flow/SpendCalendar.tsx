import { useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';

import { useTheme } from '@/theme/theme';
import { duration } from '@/theme/tokens';
import { toggleState } from '@/ui/keys';
import { useMoney } from '@/ui/money';
import { Txt } from '@/ui/Txt';
import { calendarTarget, versusAverage, type CalendarDay, type MonthCalendar } from './calendar';

const WEEK = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const dayName = (at: number) => new Date(at).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' });

const GAP = 4;
/** Room for the amount inside one day cell: a seventh of the grid, less the cell's border and padding. */
const amountRoom = (gridWidth: number) => (gridWidth - 6 * GAP) / 7 - 8;
/** Rough width of a 12 px label: full-width characters, with half for a dot or comma. Errs wide. */
const labelWidth = (text: string) => [...text].reduce((w, ch) => w + (ch === '.' || ch === ',' ? 3.6 : 7.6), 0);

/**
 * A short amount that fits a day's cell: "€46", "€1.2k". When the cell is too narrow for that
 * (the smallest phones), the currency sign goes ("2.9k", "610") rather than the amount being cut
 * to "€2.…". The month's totals above the calendar and the picked day's card both name the currency.
 */
function short(cents: number, money: (c: number) => string, room: number): string {
  if (cents <= 0) return '';
  // "€1,200" reads as "€1.2k" in a cell this small.
  if (cents < 100) return '<' + money(100);
  const full = cents >= 100_000 ? money(Math.round(cents / 10_000) * 10_000).replace(/,(\d)\d\d$/, '.$1k').replace('.0k', 'k') : money(cents);
  return room <= 0 || labelWidth(full) <= room ? full : full.replace(/^[^\d]+/, '');
}

/**
 * The month's spending as a calendar: each day shaded by how much went out, darkest for the biggest
 * days, a green dot where money came in. Tapping a day picks it; tapping it again lets go.
 */
export function SpendCalendar({ cal, now, selected, onSelect }: { cal: MonthCalendar; now: number; selected: number | null; onSelect: (day: number | null) => void }) {
  const { c } = useTheme();
  const { money, hidden } = useMoney();
  const reduce = useReducedMotion();
  // On web, an entering animation hides the day from Tab until its delay elapses.
  const animateDays = Platform.OS !== 'web' && !reduce;
  const [entry, setEntry] = useState(() => selected ?? cal.days.findLast(d => d.at <= now)?.day ?? 1);
  const dayKeys = (day: number) => Platform.OS !== 'web' ? {} : {
    tabIndex: day === entry ? 0 as const : -1 as const,
    onFocus: () => setEntry(day),
    onKeyDown(event: React.KeyboardEvent<HTMLElement>) {
      if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const next = calendarTarget(day, cal.days.length, event.key);
      if (next === null) return;
      event.preventDefault();
      const grid = event.currentTarget.closest('[role="group"]');
      grid?.querySelectorAll<HTMLElement>('[role="button"]')[next - 1]?.focus();
    },
  };
  const [gridWidth, setGridWidth] = useState(0);
  const room = gridWidth > 0 ? amountRoom(gridWidth) : 0;
  // Shades from the theme's own greys, so both themes read the same: none to most.
  const shades = [c.s1, c.line2, c.ink3, c.ink2, c.ink];
  const ink = (level: CalendarDay['level']) => (level >= 2 ? c.bg : c.ink2);
  const cells: (CalendarDay | null)[] = [...Array.from({ length: cal.lead }, () => null), ...cal.days];
  const rows: (CalendarDay | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) rows.push([...cells.slice(i, i + 7), ...Array.from({ length: Math.max(0, 7 - cells.slice(i, i + 7).length) }, () => null)]);
  const pick = selected !== null ? cal.days[selected - 1] ?? null : null;
  const versus = pick && !hidden && !cal.days.some(d => d.unknown) ? versusAverage(pick, cal.averageCents) : null;
  const spendLabel = (d: CalendarDay) => {
    if (!d.spentCents && !d.unknown) return 'nothing spent';
    const known = d.spentCents ? `spent ${hidden ? 'an amount hidden' : money(d.spentCents, { cents: d.spentCents % 100 !== 0 })}` : '';
    return [known, d.unknown ? `${d.unknown} awaiting a rate` : ''].filter(Boolean).join(', ');
  };

  return (
    <View role={Platform.OS === 'web' ? 'group' : undefined} accessibilityLabel="Spending by day" style={{ gap: GAP }} onLayout={(e) => setGridWidth(e.nativeEvent.layout.width)}>
      <View style={{ flexDirection: 'row', gap: GAP }}>
        {WEEK.map((w, i) => <Txt key={i} v="label" c="ink3" style={{ flex: 1, textAlign: 'center' }}>{w}</Txt>)}
      </View>
      {rows.map((row, r) => (
        <View key={r} style={{ flexDirection: 'row', gap: GAP }}>
          {row.map((d, i) => d === null ? <View key={i} style={{ flex: 1 }} /> : (
            <Animated.View key={i} style={{ flex: 1 }} entering={animateDays ? FadeIn.duration(duration.morph).delay(d.day * 14) : undefined}>
              <Pressable onPress={() => onSelect(selected === d.day ? null : d.day)} accessibilityRole="button" {...toggleState(selected === d.day)} {...dayKeys(d.day)}
                accessibilityLabel={`${dayName(d.at)}: ${spendLabel(d)}${d.income ? ', money came in' : ''}`}
                style={{ minHeight: 48, borderRadius: 10, paddingVertical: 4, paddingHorizontal: 2, justifyContent: 'space-between', backgroundColor: shades[d.level], borderWidth: 2, borderColor: selected === d.day ? c.ink : 'transparent' }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 2 }}>
                  <Txt v="label" style={{ color: ink(d.level), textTransform: 'none', letterSpacing: 0 }}>{d.day}</Txt>
                  {d.income && <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: c.up }} />}
                </View>
                <Txt v="label" numberOfLines={1} style={{ color: ink(d.level), textTransform: 'none', letterSpacing: 0 }}>{hidden ? '' : d.unknown && !d.spentCents ? '—' : short(d.spentCents, (x) => money(x), room)}</Txt>
              </Pressable>
            </Animated.View>
          ))}
        </View>
      ))}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
        <Txt v="small" c="ink2">Less</Txt>
        {shades.map((s, i) => <View key={i} style={{ width: 14, height: 14, borderRadius: 4, backgroundColor: s }} />)}
        <Txt v="small" c="ink2">More</Txt>
        <View style={{ marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: c.up }} />
          <Txt v="small" c="ink2">Money in</Txt>
        </View>
      </View>
      {pick && (
        <View style={{ marginTop: 10, padding: 14, borderRadius: 18, backgroundColor: c.s1, gap: 2 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 8 }}>
            <Txt v="cardTitle">{dayName(pick.at)}</Txt>
            <Txt v="figure" style={{ fontSize: 17 }}>{pick.spentCents > 0 ? `−${money(pick.spentCents, { cents: true })}` : pick.unknown ? '—' : money(0)}</Txt>
          </View>
          <Txt v="small" c="ink2">{[
            pick.count ? `${pick.count} ${pick.count === 1 ? 'purchase' : 'purchases'}` : 'Nothing spent',
            pick.unknown ? `${pick.unknown} awaiting a rate` : versus,
          ].filter(Boolean).join(' · ')}</Txt>
        </View>
      )}
    </View>
  );
}
