import { webFont } from '@/theme/webFont';
import { Platform, Pressable, TextInput, View } from 'react-native';

import { parseAmount } from '@/domain/amount';
import { useTheme } from '@/theme/theme';
import { choiceKeys } from './keys';
import { Txt } from './Txt';

/** Reads "12,500.5", "12,50" or "€4.50" into cents (see `parseAmount`); null for anything else, a negative or more than two decimals. */
export function toCents(text: string): number | null {
  const n = parseAmount(text.replace(/[€$]/g, ''));
  if (Number.isNaN(n) || n < 0) return null;
  const cents = Math.round(n * 100);
  // A third decimal is off by at least 0.1 of a cent; float noise stays far below 0.005 up to billions.
  return Math.abs(n * 100 - cents) > 0.005 ? null : cents;
}

export function Field({ label, value, onChangeText, numeric, kind, disabled }: { label: string; value: string; onChangeText: (t: string) => void; numeric?: boolean; kind?: 'url' | 'secret'; disabled?: boolean }) {
  const { c } = useTheme();
  return (
    <View style={{ gap: 4, flex: 1, minWidth: 120 }}>
      <Txt v="small" c="ink3">{label}</Txt>
      <TextInput editable={!disabled} value={value} onChangeText={onChangeText} accessibilityLabel={label} keyboardType={numeric ? 'decimal-pad' : kind === 'url' ? 'url' : 'default'} inputMode={numeric ? 'decimal' : kind === 'url' ? 'url' : 'text'}
        secureTextEntry={kind === 'secret'} autoCapitalize={kind ? 'none' : undefined} autoCorrect={kind ? false : undefined}
        style={{ minHeight: 48, borderRadius: 14, paddingHorizontal: 16, backgroundColor: c.s1, color: c.ink, borderWidth: 1, borderColor: c.stroke, fontFamily: Platform.OS === 'web' ? webFont(numeric ? 'JetBrainsMono_500Medium' : 'Manrope_500Medium') : numeric ? 'JetBrainsMono_500Medium' : 'Manrope_500Medium', fontSize: 16 }} />
    </View>
  );
}

export function Seg<T extends string>({ options, value, onChange, label, disabled, activation }: { options: [T, string][]; value: T; onChange: (v: T) => void; label: string; disabled?: boolean; activation?: 'explicit' }) {
  const { c } = useTheme();
  const entry = options.some(([id]) => id === value) ? value : options[0]?.[0];
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', maxWidth: '100%', gap: 2, padding: 3, borderRadius: 999, backgroundColor: c.s2, alignSelf: 'flex-start' }} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map(([v, l]) => (
        <Pressable key={v} disabled={disabled} onPress={() => onChange(v)} {...(disabled ? {} : choiceKeys(entry === v, activation))} accessibilityRole="radio" aria-checked={value === v} style={({ pressed }) => ({ minWidth: 56, minHeight: 44, paddingHorizontal: 12, borderRadius: 999, alignItems: 'center', justifyContent: 'center', backgroundColor: value === v ? c.bg : 'transparent', opacity: pressed ? 0.72 : 1 })}>
          <Txt v="small" c={value === v ? 'ink' : 'ink3'} style={{ fontFamily: 'Manrope_700Bold' }}>{l}</Txt>
        </Pressable>
      ))}
    </View>
  );
}

