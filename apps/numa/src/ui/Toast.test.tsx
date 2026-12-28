import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { ToastProvider, useToast } from './Toast.web';

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
jest.mock('@/theme/theme', () => ({ useTheme: () => ({ c: { bg: '#fff', ink: '#000' } }) }));

it('keeps a focused Undo available but never extends a replacement notification', () => {
  jest.useFakeTimers();
  let tree!: ReactTestRenderer;
  let show!: ReturnType<typeof useToast>;
  function Client() { show = useToast(); return null; }
  const action = { label: 'Undo', onPress: jest.fn() };
  try {
    act(() => { tree = create(<ToastProvider><Client /></ToastProvider>); });
    act(() => show({ text: 'Saved', action }));
    const button = () => tree.root.findByProps({ accessibilityRole: 'button' });
    act(() => { button().props.onFocus?.(); });
    act(() => { jest.advanceTimersByTime(7000); });
    expect(button()).toBeDefined();
    act(() => { button().props.onBlur(); });
    act(() => { jest.advanceTimersByTime(6000); });
    expect(tree.root.findAllByProps({ accessibilityRole: 'button' })).toHaveLength(0);
    act(() => show({ text: 'Saved again', action }));
    act(() => { button().props.onHoverIn(); });
    act(() => { jest.advanceTimersByTime(7000); });
    expect(button()).toBeDefined();
    act(() => show({ text: 'Replacement' }));
    act(() => { jest.advanceTimersByTime(6000); });
    expect(tree.root.findAllByProps({ accessibilityRole: 'alert' })).toHaveLength(0);
    expect(action.onPress).not.toHaveBeenCalled();
  } finally {
    act(() => tree.unmount());
    jest.useRealTimers();
  }
});
