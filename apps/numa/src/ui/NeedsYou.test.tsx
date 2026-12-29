import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

import { demoAttention } from '@/data/demo';
import type { Attention } from '@/domain/types';
import { NeedsYou } from './NeedsYou';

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

let tree: TestRenderer.ReactTestRenderer | undefined;
afterEach(() => {
  if (tree) act(() => tree?.unmount());
  tree = undefined;
  mockDismiss.mockClear();
  mockHideAmounts = false;
});

const textIn = (node: TestRenderer.ReactTestInstance): string => node.children.map((child) => (typeof child === 'string' ? child : textIn(child))).join('');
const buttons = () => tree!.root.findAll((node) => node.props.accessibilityRole === 'button', { deep: false });
const press = (name: string) => buttons().find((node) => textIn(node) === name)!;

test('a signed-in action runs', () => {
  act(() => { tree = TestRenderer.create(<NeedsYou items={[{ ...item, primary: 'Got it', secondary: 'Later' }]} />); });
  act(() => { press('Got it').props.onPress(); });
  expect(mockDismiss).toHaveBeenCalledWith('tax', { title: item.title, later: false });
});

test('demo actions stay visible and do not run', () => {
  act(() => { tree = TestRenderer.create(<NeedsYou items={[item]} readOnly />); });
  const primary = press('Mark as paid');
  const secondary = press('Estimate');
  expect(primary.props.disabled).toBe(true);
  expect(primary.props['aria-disabled']).toBe(true);
  expect(secondary.props.disabled).toBe(true);
  expect(primary.props.onPress).toBeUndefined();
  act(() => { primary.props.onPress?.(); secondary.props.onPress?.(); });
  expect(mockDismiss).not.toHaveBeenCalled();
});

test('masks action button labels and accessible names when Hide amounts is on', () => {
  const custom: Attention = {
    id: 'rent', urgency: 'due', title: 'Rent due', body: 'Pay €1,800.', primary: 'Pay €1,800', secondary: 'Split $450', doneText: 'Paid €1,800', raisedAt: '2026-10-11T08:00:00Z',
  };
  mockHideAmounts = true;
  act(() => { tree = TestRenderer.create(<NeedsYou items={[...demoAttention, custom]} readOnly />); });

  const allButtons = buttons();
  const labels = allButtons.map((node) => textIn(node));
  const accessibleNames = allButtons.map((node) => node.props.accessibilityLabel ?? textIn(node));

  expect(labels).toContain('Use €••,•••');
  expect(labels).toContain('Pay €•,•••');
  expect(labels).toContain('Split $•••');
  expect(accessibleNames).toContain('Use €••,•••');
  expect(accessibleNames).toContain('Pay €•,•••');
  expect(accessibleNames).toContain('Split $•••');
  for (const label of [...labels, ...accessibleNames]) {
    expect(label).not.toMatch(/[0-9]/);
  }
  const watchButton = press('Use €••,•••');
  expect(watchButton.props.accessibilityLabel).toBe('Use €••,•••');
});

test('keeps unmasked action button labels and accessible names when Hide amounts is off', () => {
  mockHideAmounts = false;
  act(() => { tree = TestRenderer.create(<NeedsYou items={demoAttention} readOnly />); });

  const watchButton = press('Use €12,650');
  expect(watchButton).toBeDefined();
  expect(watchButton.props.accessibilityLabel).toBe('Use €12,650');
});
