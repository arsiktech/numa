import { router } from 'expo-router';
import { ActivityIndicator, Pressable, View } from 'react-native';

import { useCloudData } from '@/data/cloud';
import { useTheme } from '@/theme/theme';
import { Txt } from './Txt';

/** A detail query can still be waiting after its parent portfolio failed to load. */
export function PortfolioStatus() {
  const data = useCloudData();
  const { c } = useTheme();
  if (data.status === 'ready' || data.status === 'loading') {
    return <ActivityIndicator style={{ marginTop: 60 }} accessibilityLabel="Loading" />;
  }
  const failed = data.status === 'error';
  return (
    <View style={{ marginTop: 24, gap: 12 }}>
      <Txt v="body" c="ink2" accessibilityRole="alert">{failed ? data.message : 'Set up a space on Home to get started.'}</Txt>
      <Pressable onPress={failed ? data.retry : () => router.navigate('/')} accessibilityRole="button"
        style={({ pressed }) => ({ alignSelf: 'flex-start', minHeight: 48, paddingHorizontal: 16, borderRadius: 999, backgroundColor: c.ink, justifyContent: 'center', opacity: pressed ? 0.72 : 1 })}>
        <Txt v="body" c="bg" style={{ fontFamily: 'Manrope_700Bold' }}>{failed ? 'Try again' : 'Go to Home'}</Txt>
      </Pressable>
    </View>
  );
}
