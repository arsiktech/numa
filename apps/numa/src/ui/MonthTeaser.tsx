import { View } from 'react-native';

import type { FlowSummary } from '@/domain/flow';
import { useTheme } from '@/theme/theme';
import { useMoney } from './money';
import { PressableLink } from './PressableLink';
import { Txt } from './Txt';

export function MonthTeaser({ month, flow, missing }: { month: string; flow: FlowSummary; missing: number }) {
  const { c } = useTheme();
  const { money, hidden, mask } = useMoney();
  const nothing = flow.inCents === 0 && flow.outCents === 0;
  const kept = flow.keptCents >= 0;
  const exact = (cents: number) => money(cents, { cents: cents % 100 !== 0 });
  const incoming = exact(flow.inCents);
  const outgoing = exact(flow.outCents);
  const warning = 'Waiting for an exchange rate';
  const excluded = missing === 1 ? '1 transaction left out' : `${missing} transactions left out`;
  const known = [flow.inCents && `in ${incoming}`, flow.outCents && `out ${outgoing}`].filter(Boolean).join(' · ');
  const summary = missing ? `${warning}. ${excluded}. ${known ? 'Known · ' + known : ''}`
    : nothing ? 'Nothing logged yet' : hidden ? 'Amounts hidden' : `In ${incoming}, out ${outgoing}`;
  const look = (pressed: boolean) => ({ padding: 16, borderRadius: 18, backgroundColor: c.s1, opacity: pressed ? 0.72 : 1 });
  if (missing) return (
    <PressableLink href="/flow" accessibilityLabel={`${month} so far. ${summary}`} look={look}>
      <Txt v="cardTitle">{month} so far</Txt>
      <Txt v="body" c="warn" style={{ marginTop: 6 }}>{warning}</Txt>
      <Txt v="small" c="ink2">{excluded} · View in Flow ›</Txt>
      {!!known && <Txt v="figureSm" c="ink2" style={{ marginTop: 8 }}>Known · {known}</Txt>}
    </PressableLink>
  );
  return (
    <PressableLink href="/flow" accessibilityLabel={`${month} so far. ${summary}`} look={look}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', columnGap: 12 }}>
          <Txt v="cardTitle">{month} so far</Txt>
          {nothing ? (
            <Txt v="small" c="ink2">Nothing logged yet</Txt>
          ) : kept ? (
            <Txt v="figureSm" c="upInk">kept {exact(flow.keptCents)} · {mask(String(Math.round(flow.keptShare * 100)))}%</Txt>
          ) : (
            <Txt v="figureSm" style={{ color: c.down }}>{exact(-flow.keptCents)} more out than in</Txt>
          )}
        </View>
        <View style={{ marginTop: 12, flexDirection: 'row', gap: 2, height: 8, borderRadius: 4, overflow: 'hidden' }}>
          <View style={{ flexGrow: flow.outCents, flexBasis: 0, backgroundColor: c.ink3 }} />
          <View style={{ flexGrow: Math.max(flow.keptCents, 0), flexBasis: 0, backgroundColor: c.up }} />
        </View>
        <View style={{ marginTop: 8, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 12 }}>
          <Txt v="figureSm" c="ink2">in {incoming}</Txt>
          <Txt v="figureSm" c="ink2">out {outgoing}</Txt>
        </View>
    </PressableLink>
  );
}
