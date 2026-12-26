import { DarkTheme, DefaultTheme, Stack, ThemeProvider as NavigationTheme } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View } from 'react-native';
import { DeviceProvider, useDevice } from '../device/context';
import { t } from '../i18n';
import { LockProvider } from '../lock';
import { ThemeProvider, useTheme } from '../theme';
import { Body, Button, Panel, Screen, styles } from '../ui';

function Navigation() {
  const { name, colors } = useTheme();
  const { phase, resetStore } = useDevice();
  const base = name === 'dark' ? DarkTheme : DefaultTheme;
  const navigationTheme = {
    ...base,
    colors: {
      ...base.colors,
      primary: colors.accentText,
      background: colors.canvas,
      card: colors.surface,
      text: colors.text,
      border: colors.border,
    },
  };

  if (phase === 'loading') return <View style={[styles.fill, { backgroundColor: colors.canvas }]} />;
  if (phase === 'unreadable') {
    return (
      <Screen>
        <Panel>
          <Body error>{t('phone.store.unreadable')}</Body>
          <Button label={t('phone.store.reset')} primary onPress={() => void resetStore()} />
        </Panel>
      </Screen>
    );
  }

  return (
    <NavigationTheme value={navigationTheme}>
      <StatusBar style={name === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Protected guard={phase === 'paired'}>
          <Stack.Screen name="(tabs)" />
        </Stack.Protected>
        <Stack.Protected guard={phase === 'unpaired'}>
          <Stack.Screen name="pair" />
        </Stack.Protected>
      </Stack>
    </NavigationTheme>
  );
}

export default function RootLayout() {
  return (
    <ThemeProvider>
      <DeviceProvider>
        <LockProvider>
          <Navigation />
        </LockProvider>
      </DeviceProvider>
    </ThemeProvider>
  );
}
