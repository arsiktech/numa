import { useState } from 'react';
import { Pressable, View } from 'react-native';

import type { ExpenseBreakdown } from '@/data/expenseCategories';
import { useTheme } from '@/theme/theme';
import { useMoney } from './money';
import { Txt } from './Txt';

export function ExpenseCategories({ breakdown, wide }: { breakdown: ExpenseBreakdown; wide: boolean }) {
  const { c } = useTheme();
  const { money, mask, hidden } = useMoney();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const toggle = (id: string) => setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));

  return (
    <View testID="expense-categories" style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Txt v="section" accessibilityRole="header">Expenses</Txt>
          <Txt v="small" c="ink3">{breakdown.periodLabel}</Txt>
        </View>
        <Txt v="figure" c="ink2">
          {breakdown.unconvertedCount > 0 ? '—' : money(breakdown.totalCents, { cents: true })}
        </Txt>
      </View>

      {breakdown.unconvertedCount > 0 && (
        <Txt v="small" c="warn">
          {breakdown.unconvertedCount} {breakdown.unconvertedCount === 1 ? 'purchase' : 'purchases'} in another currency left out until today’s exchange rate loads.
        </Txt>
      )}

      {breakdown.categories.length === 0 ? (
        <View style={{ padding: 16, borderRadius: 18, backgroundColor: c.s1 }}>
          <Txt v="small" c="ink2">No expenses logged in {breakdown.periodLabel} yet.</Txt>
        </View>
      ) : (
        <View style={{ borderRadius: 18, backgroundColor: c.s1, overflow: 'hidden' }}>
          {breakdown.categories.map((cat, idx) => {
            const isOpen = Boolean(expanded[cat.id]);
            const count = cat.purchases.length;
            const sharePct = Math.round(cat.share * 100);
            return (
              <View
                key={cat.id}
                style={{
                  borderBottomWidth: idx === breakdown.categories.length - 1 ? 0 : 1,
                  borderBottomColor: c.line,
                }}
              >
                <Pressable
                  testID={`expense-category-${cat.name}`}
                  onPress={() => toggle(cat.id)}
                  accessibilityRole="button"
                  aria-expanded={isOpen}
                  accessibilityLabel={`${cat.name}, ${count} ${count === 1 ? 'purchase' : 'purchases'}, ${hidden ? 'amount hidden' : money(cat.totalCents, { cents: true })}`}
                  style={({ pressed }) => ({
                    paddingHorizontal: 16,
                    paddingVertical: 14,
                    backgroundColor: pressed ? c.s2 : 'transparent',
                    gap: 8,
                  })}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                      <Txt v="cardTitle" numberOfLines={1}>{cat.name}</Txt>
                      <Txt v="small" c="ink3">
                        {count} {count === 1 ? 'purchase' : 'purchases'} · {sharePct}%
                      </Txt>
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <Txt v="figure" c="ink">{cat.hasUnconverted ? '—' : money(cat.totalCents, { cents: true })}</Txt>
                      <Txt v="body" c="ink3" style={{ width: 14, textAlign: 'center' }}>{isOpen ? '⌄' : '›'}</Txt>
                    </View>
                  </View>
                  <View style={{ height: 4, borderRadius: 2, backgroundColor: c.s2, overflow: 'hidden' }}>
                    <View style={{ width: `${Math.max(4, Math.min(100, Math.round(cat.share * 100)))}%`, height: '100%', borderRadius: 2, backgroundColor: c.warn }} />
                  </View>
                </Pressable>

                {isOpen && (
                  <View
                    testID={`expense-purchases-${cat.name}`}
                    style={{
                      backgroundColor: c.bg,
                      borderTopWidth: 1,
                      borderTopColor: c.line,
                      paddingHorizontal: 16,
                      paddingTop: 6,
                      paddingBottom: wide ? 6 : 16,
                    }}
                  >
                    {wide && (
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          paddingVertical: 8,
                          borderBottomWidth: 1,
                          borderBottomColor: c.line,
                          gap: 12,
                        }}
                      >
                        <Txt v="label" c="ink3" style={{ width: 76 }}>DATE</Txt>
                        <Txt v="label" c="ink3" style={{ flex: 1.5 }}>MERCHANT</Txt>
                        <Txt v="label" c="ink3" style={{ flex: 1 }}>CARD</Txt>
                        <Txt v="label" c="ink3" style={{ width: 112, textAlign: 'right' }}>AMOUNT</Txt>
                      </View>
                    )}

                    {cat.purchases.map((p, pIdx) => {
                      const amountText = p.amountCents === null ? '—' : money(p.amountCents, { cents: true });
                      const rowBorder = pIdx === cat.purchases.length - 1 ? 0 : 1;
                      if (wide) {
                        return (
                          <View
                            key={p.id}
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              paddingVertical: 10,
                              borderBottomWidth: rowBorder,
                              borderBottomColor: c.line,
                              gap: 12,
                            }}
                          >
                            <Txt v="small" c="ink2" style={{ width: 76 }} numberOfLines={1}>{p.dateLabel}</Txt>
                            <Txt v="body" style={{ flex: 1.5, fontFamily: 'Manrope_600SemiBold', fontSize: 14.5, lineHeight: 20 }} numberOfLines={1}>{mask(p.merchant)}</Txt>
                            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}>
                              <View style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: c.s1 }}>
                                <Txt v="small" c="ink2" style={{ fontSize: 12 }} numberOfLines={1}>{mask(p.card)}</Txt>
                              </View>
                            </View>
                            <Txt v="figureSm" c="ink" style={{ width: 112, textAlign: 'right' }}>{amountText}</Txt>
                          </View>
                        );
                      }
                      return (
                        <View
                          key={p.id}
                          style={{
                            paddingVertical: 10,
                            borderBottomWidth: rowBorder,
                            borderBottomColor: c.line,
                            gap: 2,
                          }}
                        >
                          <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 10 }}>
                            <Txt v="body" style={{ flex: 1, fontFamily: 'Manrope_600SemiBold', fontSize: 14.5, lineHeight: 20 }} numberOfLines={1}>{mask(p.merchant)}</Txt>
                            <Txt v="figureSm" c="ink">{amountText}</Txt>
                          </View>
                          <Txt v="small" c="ink2" numberOfLines={1}>
                            {p.dateLabel} · {mask(p.card)}
                          </Txt>
                        </View>
                      );
                    })}
                  </View>
                )}
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}
