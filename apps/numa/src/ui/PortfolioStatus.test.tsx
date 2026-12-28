import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { ActivityIndicator } from 'react-native';
import { router } from 'expo-router';
import { useCloudData } from '@/data/cloud';
import { PortfolioStatus } from './PortfolioStatus';
import { Txt } from './Txt';

jest.mock('expo-router', () => ({ router: { navigate: jest.fn() } }));
jest.mock('@/data/cloud', () => ({ useCloudData: jest.fn() }));
jest.mock('@/theme/theme', () => ({ useTheme: () => ({ c: { bg: '#fff', ink: '#000' } }) }));

it('replaces loading with the portfolio error and retries in place without creating a space', () => {
  const mockData = jest.mocked(useCloudData);
  const retry = jest.fn();
  const createSpace = jest.fn();
  mockData.mockReturnValue({ status: 'loading' });
  let tree!: ReactTestRenderer;
  act(() => { tree = create(<PortfolioStatus />); });
  expect(tree.root.findByType(ActivityIndicator).props.accessibilityLabel).toBe('Loading');
  mockData.mockReturnValue({ status: 'error', message: 'Connection failed', retry });
  act(() => tree.update(<PortfolioStatus />));
  expect(tree.root.findAllByType(ActivityIndicator)).toHaveLength(0);
  expect(tree.root.findAllByType(Txt).find(t => t.props.accessibilityRole === 'alert')?.props.children).toBe('Connection failed');
  act(() => { tree.root.findByProps({ accessibilityRole: 'button' }).props.onPress(); });
  expect(retry).toHaveBeenCalledTimes(1);
  mockData.mockReturnValue({ status: 'needsSpace', create: createSpace });
  act(() => tree.update(<PortfolioStatus />));
  act(() => { tree.root.findByProps({ accessibilityRole: 'button' }).props.onPress(); });
  expect(router.navigate).toHaveBeenCalledWith('/');
  expect(createSpace).not.toHaveBeenCalled();
  act(() => tree.unmount());
});
