import { Pressable, View } from 'react-native';

import type { FlowLine } from '@/domain/types';
import { useTheme } from '@/theme/theme';
import { toggleState } from '@/ui/keys';
import { useMoney } from '@/ui/money';
import { Txt } from '@/ui/Txt';

/** Shares are of recorded spending, independent of income or the current selection. */
export function Spending({ lines, total, focus, onFocus, partial }: {
  partial: boolean;
  lines: FlowLine[];
  total: number;
  focus: string | null;
  onFocus: (id: string | null) => void;
}) {
  const { c } = useTheme();
  const { money, hidden } = useMoney();
  if (!lines.length) return <Txt c="ink2">{partial ? 'Spending needs an exchange rate.' : 'No spending recorded this month.'}</Txt>;
  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
        <Txt v="section" accessibilityRole="header">{partial ? 'Known spending' : 'Spending'}</Txt>
        <Txt v="figure">{money(total, { cents: total % 100 !== 0 })}</Txt>
      </View>
      {lines.map(line => {
        const selected = focus === line.id;
        const percent = total > 0 ? 100 * line.cents / total : 0;
        const share = percent > 0 && percent < 1 ? '<1%' : `${Math.round(percent)}%`;
        const amount = money(line.cents, { cents: line.cents % 100 !== 0 });
        const ink = selected ? c.bg : c.ink;
        return (
          <Pressable key={line.id} onPress={() => onFocus(selected ? null : line.id)}
            accessibilityRole="button" {...toggleState(selected)}
            accessibilityLabel={`${line.label}, ${hidden ? 'amount hidden' : `${amount}, ${share} of ${partial ? 'known ' : ''}spending`}. ${selected ? 'Clear filter' : 'Show purchases'}`}
            style={({ pressed }) => ({
              minHeight: 56, padding: 12, marginHorizontal: -12, borderRadius: 14, gap: 8, justifyContent: 'center',
              backgroundColor: selected ? c.ink : 'transparent', opacity: pressed ? 0.72 : 1,
            })}>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 12 }}>
              <Txt v="cardTitle" style={{ flex: 1, color: ink }}>{line.label}</Txt>
              {!hidden && <Txt v="figureSm" style={{ color: selected ? c.bg : c.ink2 }}>{share}</Txt>}
              <Txt v="figure" style={{ color: ink }}>{amount}</Txt>
            </View>
            {!hidden && (
              <View style={{ height: 4, borderRadius: 999, backgroundColor: selected ? c.stroke : c.s2 }}>
                <View style={{ height: 4, borderRadius: 999, width: `${percent}%`, minWidth: 1, backgroundColor: ink }} />
              </View>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}
