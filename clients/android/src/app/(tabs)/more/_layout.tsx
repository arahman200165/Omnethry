import { Stack } from 'expo-router';
import { HostIndicator } from '../../../host-status';
import { t } from '../../../i18n';
import { useHeader } from '../../../use-header';

// A deep link into Review or System still has More underneath for Back.
export const unstable_settings = { anchor: 'index' };

export default function MoreLayout() {
  const header = useHeader();
  return (
    <Stack screenOptions={{ ...header, headerRight: () => <HostIndicator /> }}>
      <Stack.Screen name="index" options={{ title: t('nav.more') }} />
      <Stack.Screen name="review" options={{ title: t('nav.review') }} />
      <Stack.Screen name="system" options={{ title: t('nav.system') }} />
    </Stack>
  );
}
