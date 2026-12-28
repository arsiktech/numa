import { Platform } from 'react-native';
import { choiceKeys } from './keys';

beforeAll(() => { jest.replaceProperty(Platform, 'OS', 'web' as typeof Platform.OS); });
afterAll(() => { jest.restoreAllMocks(); });

function group(role = 'tab') {
  const members = [0, 1, 2].map(i => ({
    getAttribute: (name: string) => name === 'role' ? role : null,
    hasAttribute: (name: string) => name === 'disabled' && i === 1,
    closest: () => ({ querySelectorAll: () => members }),
    focus: jest.fn(), click: jest.fn(),
  }));
  function key(index: number, key: string, explicit = false) {
    const event = { key, currentTarget: members[index], preventDefault: jest.fn() };
    choiceKeys(index === 0, explicit ? 'explicit' : 'automatic').onKeyDown?.(event as unknown as React.KeyboardEvent<HTMLElement>);
    return event;
  }
  return { members, key };
}

it('moves focus with selection, skipping disabled choices and wrapping within the group', () => {
  const { members, key } = group();
  expect(choiceKeys(true).tabIndex).toBe(0);
  expect(choiceKeys(false).tabIndex).toBe(-1);
  expect(key(0, 'ArrowRight').preventDefault).toHaveBeenCalled();
  expect(members[1].focus).not.toHaveBeenCalled();
  expect(members[2].focus).toHaveBeenCalled();
  expect(members[2].click).toHaveBeenCalledTimes(1);
  key(2, 'ArrowRight');
  expect(members[0].focus).toHaveBeenCalled();
  expect(key(0, 'ArrowDown').preventDefault).not.toHaveBeenCalled();
});

it('requires explicit activation when browsing spaces or currencies that write immediately', () => {
  const { members, key } = group('radio');
  key(0, 'ArrowDown', true);
  expect(members[2].focus).toHaveBeenCalled();
  expect(members[2].click).not.toHaveBeenCalled();
  key(2, ' ', true);
  expect(members[2].click).toHaveBeenCalledTimes(1);
});
