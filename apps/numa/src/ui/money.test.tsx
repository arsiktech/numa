import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

import { CurrencyScope, useMoney } from './money';

let mockHideAmounts = false;

jest.mock('@/state/prefs', () => ({
  usePrefs: () => ({ hideAmounts: mockHideAmounts }),
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let tree: TestRenderer.ReactTestRenderer | undefined;
afterEach(() => {
  if (tree) act(() => tree?.unmount());
  tree = undefined;
  mockHideAmounts = false;
});

function readMoney(currency: 'EUR' | 'USD' = 'EUR') {
  let value!: ReturnType<typeof useMoney>;
  function Probe() {
    value = useMoney();
    return null;
  }
  act(() => {
    tree = TestRenderer.create(
      <CurrencyScope currency={currency}>
        <Probe />
      </CurrencyScope>,
    );
  });
  return value;
}

test('returns text and formatted amounts unchanged when hideAmounts is false', () => {
  mockHideAmounts = false;
  const { mask, money, short, hidden } = readMoney('EUR');

  expect(hidden).toBe(false);
  expect(mask('Use €12,650')).toBe('Use €12,650');
  expect(mask('Rent €١٬٨٠٠ · Pay $٤٥٠ · Use €１２,６５０')).toBe('Rent €١٬٨٠٠ · Pay $٤٥٠ · Use €１２,６５０');
  expect(mask('Rent €𜳱𜳸𜳰𜳰 · Garay 𐵁𐵂𐵃')).toBe('Rent €𜳱𜳸𜳰𜳰 · Garay 𐵁𐵂𐵃');
  expect(money(1_265_000)).toBe('€12,650');
  expect(short(25_600_000)).toBe('€256k');
});

test('masks ASCII, Arabic-Indic, full-width, and Unicode 16.0 decimal digits when hideAmounts is true', () => {
  mockHideAmounts = true;
  const { mask, money, short, hidden } = readMoney('EUR');

  expect(hidden).toBe(true);
  expect(mask('Use €12,650')).toBe('Use €••,•••');
  expect(money(89_953_800)).toBe('€•••,•••');
  expect(short(25_600_000)).toBe('€•••k');

  // Arabic-Indic (U+0660-U+0669) and Extended Arabic-Indic (U+06F0-U+06F9)
  expect(mask('Rent €١٬٨٠٠')).toBe('Rent €•٬•••');
  expect(mask('Pay $٤٥٠')).toBe('Pay $•••');
  expect(mask('۰۱۲۳۴۵۶۷۸۹')).toBe('••••••••••');

  // Full-width digits (U+FF10-U+FF19)
  expect(mask('Use €１２,６５０')).toBe('Use €••,•••');

  // Unicode 16.0 decimal digit blocks omitted by Hermes's Unicode 15.1 /\p{Nd}/u table
  const outlined = Array.from({ length: 10 }, (_, d) => String.fromCodePoint(0x1ccf0 + d)).join('');
  const garay = Array.from({ length: 10 }, (_, d) => String.fromCodePoint(0x10d40 + d)).join('');
  const sunuwar = Array.from({ length: 10 }, (_, d) => String.fromCodePoint(0x11bf0 + d)).join('');
  const kiratRai = Array.from({ length: 10 }, (_, d) => String.fromCodePoint(0x16d70 + d)).join('');
  const olOnal = Array.from({ length: 10 }, (_, d) => String.fromCodePoint(0x1e5f1 + d)).join('');

  expect(mask('Rent €𜳱𜳸𜳰𜳰')).toBe('Rent €••••');
  expect(mask(outlined)).toBe('••••••••••');
  expect(mask(`Pay €${String.fromCodePoint(0x10d41, 0x10d42, 0x10d43)}`)).toBe('Pay €•••');
  expect(mask(garay)).toBe('••••••••••');
  expect(mask(sunuwar)).toBe('••••••••••');
  expect(mask(kiratRai)).toBe('••••••••••');
  expect(mask(olOnal)).toBe('••••••••••');
});

test('preserves non-decimal numerals, symbols, punctuation, astral emoji, and lone surrogates', () => {
  mockHideAmounts = true;
  const { mask } = readMoney('EUR');

  expect(mask('')).toBe('');
  expect(mask('Mark as paid')).toBe('Mark as paid');
  expect(mask('€$£¥₿,.-+−%()')).toBe('€$£¥₿,.-+−%()');
  expect(mask('ⅡⅣⅩ ²³₂ ①② ½¾ 一二〇')).toBe('ⅡⅣⅩ ²³₂ ①② ½¾ 一二〇');
  expect(mask('🚀 €12,650 🏦 👨‍👩‍👧‍👦 🇪🇺')).toBe('🚀 €••,••• 🏦 👨‍👩‍👧‍👦 🇪🇺');
  expect(mask('\uD83D12\uDC00')).toBe('\uD83D••\uDC00');
});

test('matches Node Unicode \\p{Nd} across every Unicode scalar value (all 770 decimal digits)', () => {
  mockHideAmounts = true;
  const { mask } = readMoney('EUR');
  const isNd = /^\p{Nd}$/u;

  let ndCount = 0;
  const mismatches: string[] = [];

  for (let cp = 0; cp <= 0x10ffff; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    const ch = String.fromCodePoint(cp);
    const digit = isNd.test(ch);
    const expected = digit ? '•' : ch;
    if (digit) ndCount++;
    const actual = mask(ch);
    if (actual !== expected) {
      mismatches.push(`U+${cp.toString(16).toUpperCase().padStart(4, '0')}: expected ${expected}, got ${actual}`);
    }
  }

  expect(ndCount).toBe(770);
  expect(mismatches).toEqual([]);
});
