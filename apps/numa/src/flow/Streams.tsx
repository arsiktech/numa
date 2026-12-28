import { useState } from 'react';
import { Pressable, View } from 'react-native';

import type { MonthFlow } from '@/domain/types';
import { useTheme } from '@/theme/theme';
import { Hint } from '@/ui/Hint';
import { toggleState } from '@/ui/keys';
import { useMoney } from '@/ui/money';
import { Txt } from '@/ui/Txt';
import { Sankey } from './FlowSankey';
import { layoutSankey } from './sankey';

export function Streams({ flow, focus, onFocus, partial }: {
  partial: boolean;
  flow: MonthFlow;
  focus: string | null;
  onFocus: (id: string | null) => void;
}) {
  const { c } = useTheme();
  const { money, hidden } = useMoney();
  // A web detail panel can take up almost half the page. Measure the actual column.
  const [room, setRoom] = useState(0);
  const height = room >= 600 ? 320 : 260;
  const layout = !partial && room > 0 ? layoutSankey(flow.incoming, flow.outgoing, room, height) : null;
  return (
    <View>
      <Hint id="flow-follow" text="Tap a stream to see its transactions." />
      {!partial && (
        <>
          <View style={{ marginTop: 16, flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 }}>
            <Txt v="label" c="ink2">Money in</Txt>
            <Txt v="label" c="ink2">Where it went</Txt>
          </View>
          <View onLayout={e => setRoom(Math.floor(e.nativeEvent.layout.width))} style={{ minHeight: height }}>
            {layout && <Sankey layout={layout} focus={focus} onFocus={onFocus} />}
          </View>
        </>
      )}
      {/* Keep even the thinnest streams accessible by keyboard and touch. */}
      <View style={{ marginTop: 16, flexDirection: 'row', flexWrap: 'wrap', gap: 6 }} accessibilityLabel="Streams">
        {[...flow.incoming, ...flow.outgoing].map(line => {
          const selected = focus === line.id;
          const amount = money(line.cents, { cents: line.cents % 100 !== 0 });
          return (
            <Pressable key={line.id} onPress={() => onFocus(selected ? null : line.id)} accessibilityRole="button"
              {...toggleState(selected)} accessibilityLabel={`${line.label}, ${hidden ? 'amount hidden' : amount}. ${selected ? 'Following' : 'Follow this stream'}`}
              style={({ pressed }) => ({
                minHeight: 44, maxWidth: '100%', paddingHorizontal: 12, borderRadius: 999, flexDirection: 'row', alignItems: 'center',
                gap: 8, backgroundColor: selected ? c.ink : c.s1, opacity: pressed ? 0.72 : 1,
              })}>
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: line.id.startsWith('income:') ? c.up : c.ink3 }} />
              <Txt v="small" numberOfLines={1} style={{ flexShrink: 1, fontFamily: 'Manrope_700Bold', color: selected ? c.bg : c.ink }}>{line.label}</Txt>
              <Txt v="figureSm" style={{ color: selected ? c.bg : c.ink2 }}>{amount}</Txt>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
