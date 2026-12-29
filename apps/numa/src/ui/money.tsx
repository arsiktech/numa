import { createContext, useContext, useMemo, type ReactNode } from 'react';

import { formatMoney, formatShort } from '@/domain/money';
import type { Currency } from '@/domain/types';
import { usePrefs } from '@/state/prefs';

// All 77 Unicode 16.0 Decimal_Number (\p{Nd}) 10-digit blocks (start..start+9),
// sorted ascending (770 digits total). Checked explicitly so masking is identical
// across Node, web, and iOS Hermes bytecode without relying on engine regex tables.
const DECIMAL_DIGIT_STARTS = [
  0x0030, 0x0660, 0x06f0, 0x07c0, 0x0966, 0x09e6, 0x0a66, 0x0ae6,
  0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66, 0x0de6, 0x0e50, 0x0ed0,
  0x0f20, 0x1040, 0x1090, 0x17e0, 0x1810, 0x1946, 0x19d0, 0x1a80,
  0x1a90, 0x1b50, 0x1bb0, 0x1c40, 0x1c50, 0xa620, 0xa8d0, 0xa900,
  0xa9d0, 0xa9f0, 0xaa50, 0xabf0, 0xff10, 0x104a0, 0x10d30, 0x10d40,
  0x11066, 0x110f0, 0x11136, 0x111d0, 0x112f0, 0x11450, 0x114d0, 0x11650,
  0x116c0, 0x116d0, 0x116da, 0x11730, 0x118e0, 0x11950, 0x11bf0, 0x11c50,
  0x11d50, 0x11da0, 0x11de0, 0x11f50, 0x16130, 0x16a60, 0x16ac0, 0x16b50,
  0x16d70, 0x1ccf0, 0x1d7ce, 0x1d7d8, 0x1d7e2, 0x1d7ec, 0x1d7f6, 0x1e140,
  0x1e2f0, 0x1e4f0, 0x1e5f1, 0x1e950, 0x1fbf0,
] as const;

function isDecimalDigit(cp: number): boolean {
  if (cp <= 0x39) return cp >= 0x30;
  if (cp < 0x0660 || cp > 0x1fbf9) return false;
  let lo = 1;
  let hi = DECIMAL_DIGIT_STARTS.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const start = DECIMAL_DIGIT_STARTS[mid];
    if (cp < start) hi = mid - 1;
    else if (cp > start + 9) lo = mid + 1;
    else return true;
  }
  return false;
}

/** Replaces every Unicode decimal digit (\p{Nd}) with '•', preserving all other characters. */
function maskDigits(text: string): string {
  let out = '';
  let start = 0;
  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i)!;
    const step = cp > 0xffff ? 2 : 1;
    if (isDecimalDigit(cp)) {
      if (i > start) out += text.slice(start, i);
      out += '•';
      start = i + step;
    }
    i += step;
  }
  if (start === 0) return text;
  return start < text.length ? out + text.slice(start) : out;
}

type MoneyValue = {
  currency: Currency;
  hidden: boolean;
  /** "€899,538" in the current currency, or "€•••,•••" while amounts are hidden. */
  money: (cents: number, opts?: { cents?: boolean; sign?: boolean }) => string;
  short: (cents: number) => string;
  /** Masks digits in any text that carries an amount. */
  mask: (text: string) => string;
};

const CurrencyContext = createContext<Currency>('EUR');

export function CurrencyScope({ currency, children }: { currency: Currency; children: ReactNode }) {
  return <CurrencyContext.Provider value={currency}>{children}</CurrencyContext.Provider>;
}

export function useMoney(): MoneyValue {
  const currency = useContext(CurrencyContext);
  const { hideAmounts: hidden } = usePrefs();
  return useMemo(() => {
    const mask = (text: string) => (hidden ? maskDigits(text) : text);
    return {
      currency,
      hidden,
      mask,
      money: (cents, opts) => mask(formatMoney(cents, currency, opts)),
      short: (cents) => mask(formatShort(cents, currency)),
    };
  }, [currency, hidden]);
}
