import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

import type { Attention } from '@/domain/types';
import { NeedsYou, NeedsYouCard } from './NeedsYou';

const mockDismiss = jest.fn();
let mockHideAmounts = false;

jest.mock('@/state/prefs', () => ({ usePrefs: () => ({ dismiss: mockDismiss, hideAmounts: mockHideAmounts }) }));
jest.mock('@/theme/theme', () => ({ useTheme: () => ({ c: { bg: '#000', ink: '#fff', ink2: '#aaa', ink3: '#777', s1: '#111', s2: '#222', down: '#f66', warn: '#fc6', upInk: '#3d3' } }) }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  FadeInDown: { delay: () => ({ duration: () => undefined }) },
  useReducedMotion: () => true,
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const item: Attention = {
  id: 'tax', urgency: 'due', title: 'Pay Q3 taxes by 20 October', body: 'About €2,140.', primary: 'Mark as paid', secondary: 'Estimate', doneText: 'Marked as paid', raisedAt: '2026-10-01T08:00:00Z',
};

const watchItem: Attention = {
  id: 'watch',
  urgency: 'housekeeping',
  title: 'Watch value is 7 months old',
  body: 'Similar watches sold for €11,900 to €13,400 this month.',
  primary: 'Use €12,650',
  secondary: 'Keep €11,900',
  doneText: 'Updated to €12,650',
  raisedAt: '2026-10-11T07:00:00Z',
};

let tree: TestRenderer.ReactTestRenderer | undefined;
afterEach(() => {
  if (tree) act(() => tree?.unmount());
  tree = undefined;
  mockDismiss.mockClear();
  mockHideAmounts = false;
});

const buttons = () => tree!.root.findAll((node) => node.props.accessibilityRole === 'button');
const press = (name: string) => buttons().find((node) => node.findAll((child) => child.props.children === name).length > 0)!;
const allText = () =>
  tree!.root
    .findAll((node) => typeof node.props.children === 'string')
    .map((node) => node.props.children as string);

test('a signed-in action runs', () => {
  act(() => { tree = TestRenderer.create(<NeedsYou items={[{ ...item, primary: 'Got it', secondary: 'Later' }]} />); });
  act(() => { press('Got it').props.onPress(); });
  expect(mockDismiss).toHaveBeenCalledWith('tax', { title: item.title, later: false });
  expect(allText()).toContain('Hidden until it changes.');
  act(() => { press('Undo').props.onPress(); });
  expect(mockDismiss).toHaveBeenCalledWith('tax', null);
  expect(press('Got it')).toBeDefined();
});

test('demo actions stay visible and do not run', () => {
  act(() => { tree = TestRenderer.create(<NeedsYou items={[item]} readOnly />); });
  const primary = press('Mark as paid');
  const secondary = press('Estimate');
  expect(primary.props.disabled).toBe(true);
  expect(primary.props['aria-disabled']).toBe(true);
  expect(primary.props.accessibilityLabel).toBe('Mark as paid');
  expect(secondary.props.disabled).toBe(true);
  expect(secondary.props.accessibilityLabel).toBe('Estimate');
  expect(primary.props.onPress).toBeUndefined();
  act(() => { primary.props.onPress?.(); secondary.props.onPress?.(); });
  expect(mockDismiss).not.toHaveBeenCalled();
});

test('masks watch action buttons (visible text and accessibilityLabel) when hideAmounts is enabled, and preserves unmasked labels when off', () => {
  mockHideAmounts = false;
  act(() => { tree = TestRenderer.create(<NeedsYou items={[watchItem]} readOnly />); });
  expect(press('Use €12,650').props.accessibilityLabel).toBe('Use €12,650');
  expect(press('Keep €11,900').props.accessibilityLabel).toBe('Keep €11,900');

  act(() => { tree?.unmount(); });
  tree = undefined;

  mockHideAmounts = true;
  act(() => { tree = TestRenderer.create(<NeedsYou items={[watchItem]} readOnly />); });
  const maskedPrimary = press('Use €••,•••');
  const maskedSecondary = press('Keep €••,•••');
  expect(maskedPrimary).toBeDefined();
  expect(maskedPrimary.props.accessibilityLabel).toBe('Use €••,•••');
  expect(maskedSecondary).toBeDefined();
  expect(maskedSecondary.props.accessibilityLabel).toBe('Keep €••,•••');
  expect(allText().join('\n')).not.toMatch(/12,650|11,900|13,400/);
});

test('masks Arabic-Indic, full-width, and Unicode 16.0 decimal digits across Got it, Later, and Undo', () => {
  mockHideAmounts = true;
  const unicodeItem: Attention = {
    id: 'unicode-rent',
    urgency: 'due',
    title: 'Rent €١٬٨٠٠ / €𜳱𜳸𜳰𜳰',
    body: `Pay $٤٥٠ and €${String.fromCodePoint(0x10d41, 0x10d42, 0x10d43)}`,
    primary: 'Use €１２,６５０',
    secondary: 'Pay $٤٥٠',
    doneText: 'Updated to €𜳱𜳸𜳰𜳰',
    raisedAt: '2026-10-11T08:00:00Z',
  };

  act(() => { tree = TestRenderer.create(<NeedsYou items={[unicodeItem]} />); });
  const maskedPrimary = press('Use €••,•••');
  const maskedSecondary = press('Pay $•••');
  expect(maskedPrimary).toBeDefined();
  expect(maskedPrimary.props.accessibilityLabel).toBe('Use €••,•••');
  expect(maskedSecondary).toBeDefined();
  expect(maskedSecondary.props.accessibilityLabel).toBe('Pay $•••');
  expect(allText()).toContain('Rent €•٬••• / €••••');
  expect(allText()).toContain('Pay $••• and €•••');

  // Got it (primary action) keeps masking intact and persists raw unmasked title for dismissal tracking
  act(() => { maskedPrimary.props.onPress(); });
  expect(mockDismiss).toHaveBeenCalledWith('unicode-rent', { title: unicodeItem.title, later: false });
  expect(allText()).toContain('Hidden until it changes.');
  expect(allText()).toContain('Rent €•٬••• / €••••');
  expect(allText()).toContain('Pay $••• and €•••');

  // Undo restores masked action buttons and labels
  act(() => { press('Undo').props.onPress(); });
  expect(mockDismiss).toHaveBeenCalledWith('unicode-rent', null);
  expect(press('Use €••,•••').props.accessibilityLabel).toBe('Use €••,•••');
  expect(press('Pay $•••').props.accessibilityLabel).toBe('Pay $•••');

  // Later (secondary action) also preserves masking and recovers cleanly on Undo
  act(() => { press('Pay $•••').props.onPress(); });
  expect(mockDismiss).toHaveBeenCalledWith('unicode-rent', { title: unicodeItem.title, later: true });
  expect(allText()).toContain('Back tomorrow.');
  act(() => { press('Undo').props.onPress(); });
  expect(press('Use €••,•••').props.accessibilityLabel).toBe('Use €••,•••');
  expect(press('Pay $•••').props.accessibilityLabel).toBe('Pay $•••');
});

test('masks item.doneText containing ASCII and Unicode 16.0 digits when hideAmounts is enabled, and preserves it when off', () => {
  const noop = () => undefined;
  const doneItem: Attention = {
    ...watchItem,
    doneText: 'Updated to €12,650 · €𜳱𜳸𜳰𜳰',
  };

  mockHideAmounts = true;
  act(() => {
    tree = TestRenderer.create(
      <NeedsYouCard item={doneItem} index={0} done readOnly={false} onPrimary={noop} onLater={noop} onUndo={noop} />,
    );
  });
  expect(allText()).toContain('Updated to €••,••• · €••••');
  expect(allText().join('\n')).not.toMatch(/12,650|𜳱|𜳸|𜳰/);

  act(() => { tree?.unmount(); });
  tree = undefined;

  mockHideAmounts = false;
  act(() => {
    tree = TestRenderer.create(
      <NeedsYouCard item={doneItem} index={0} done readOnly={false} onPrimary={noop} onLater={noop} onUndo={noop} />,
    );
  });
  expect(allText()).toContain('Updated to €12,650 · €𜳱𜳸𜳰𜳰');
});
