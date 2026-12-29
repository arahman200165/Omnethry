import { spacing } from '@omnethry/design';
import { Stack } from 'expo-router';
import { View } from 'react-native';
import { AddButton } from '../../../capture/composer-context';
import { HostIndicator } from '../../../host-status';
import { t } from '../../../i18n';
import { useHeader } from '../../../use-header';

// A deep link into Review or System still has More underneath for Back.
export const unstable_settings = { anchor: 'index' };

export default function MoreLayout() {
  const header = useHeader();
  return (
    <Stack
      screenOptions={{
        ...header,
        headerRight: () => (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.s }}>
            <HostIndicator />
            <AddButton />
          </View>
        ),
      }}
    >
      <Stack.Screen name="index" options={{ title: t('nav.more') }} />
      <Stack.Screen name="tags" options={{ title: t('tags.manage') }} />
      <Stack.Screen name="lenses" options={{ title: t('lens.settings') }} />
      <Stack.Screen name="connection" options={{ title: t('phone.connection') }} />
      <Stack.Screen name="security" options={{ title: t('phone.security') }} />
      <Stack.Screen name="preferences" options={{ title: t('nav.preferences') }} />
      <Stack.Screen name="activity" options={{ title: t('nav.activity') }} />
      <Stack.Screen name="review" options={{ title: t('nav.review') }} />
      <Stack.Screen name="system" options={{ title: t('nav.system') }} />
    </Stack>
  );
}
