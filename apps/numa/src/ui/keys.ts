import { Platform } from 'react-native';

/** One Tab stop per group. Use the same press handler as a tap, never a second path to a write. */
export function choiceKeys(active: boolean, activation: 'automatic' | 'explicit' = 'automatic') {
  if (Platform.OS !== 'web') return {};
  return {
    tabIndex: active ? 0 as const : -1 as const,
    onKeyDown(event: React.KeyboardEvent<HTMLElement>) {
      const { currentTarget, key } = event;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (key === ' ' && currentTarget.tagName !== 'BUTTON') {
        event.preventDefault();
        if (!event.repeat) currentTarget.click();
        return;
      }
      const radio = currentTarget.getAttribute('role') === 'radio';
      const back = key === 'ArrowLeft' || (radio && key === 'ArrowUp');
      const forward = key === 'ArrowRight' || (radio && key === 'ArrowDown');
      if (!back && !forward && key !== 'Home' && key !== 'End') return;
      const group = currentTarget.closest(radio ? '[role="radiogroup"]' : '[role="tablist"]');
      if (!group) return;
      const options = Array.from(group.querySelectorAll<HTMLElement>(radio ? '[role="radio"]' : '[role="tab"]'))
        .filter(el => el.getAttribute('aria-disabled') !== 'true' && !el.hasAttribute('disabled'));
      const i = options.indexOf(currentTarget);
      if (i < 0) return;
      event.preventDefault();
      const last = options.length - 1;
      const next = options[key === 'Home' ? 0 : key === 'End' ? last : (i + (back ? last : 1)) % options.length];
      if (next === currentTarget) return;
      next.focus();
      if (activation === 'automatic') next.click();
    },
  };
}

/** A filter is a toggle button on the web. Native readers announce the selected state. */
export function toggleState(selected: boolean) {
  return Platform.OS === 'web' ? { 'aria-pressed': selected } : { accessibilityState: { selected } };
}
