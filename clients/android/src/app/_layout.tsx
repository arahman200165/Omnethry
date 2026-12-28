import { DarkTheme, DefaultTheme, Stack, ThemeProvider as NavigationTheme } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View } from 'react-native';
import { ShareReceiver } from '../capture/share';
import { activity } from '../device/activity';
import { DeviceProvider, useDevice } from '../device/context';
import { HideRestricted } from '../host-status';
import { t } from '../i18n';
import { LockProvider } from '../lock';
import { LensProvider } from '../records/lens';
import { PlanningPromptsProvider } from '../records/planning-prompts';
import { RecordMenuProvider } from '../records/record-menu';
import { TriageProvider } from '../records/triage';
import { ThemeProvider, useTheme } from '../theme';
import { ReminderSync } from '../today/reminder-sync';
import { Body, Button, Panel, Screen, styles } from '../ui';
import { useHeader } from '../use-header';

function Navigation() {
  const { name, colors } = useTheme();
  const { phase, resetStore } = useDevice();
  const header = useHeader();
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
    // Sees every touch on its way to what was touched, without taking it.
    <View
      style={styles.fill}
      onStartShouldSetResponderCapture={() => {
        activity.touch();
        return false;
      }}
    >
      <NavigationTheme value={navigationTheme}>
        <StatusBar style={name === 'dark' ? 'light' : 'dark'} />
        {phase === 'paired' && <ReminderSync />}
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Protected guard={phase === 'paired'}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen
              name="record/[id]"
              options={{
                ...header,
                headerShown: true,
                title: t('inspector.title'),
                headerRight: () => <HideRestricted />,
              }}
            />
            <Stack.Screen
              name="file/[id]"
              options={{
                ...header,
                headerShown: true,
                title: t('file.section'),
                headerRight: () => <HideRestricted />,
              }}
            />
            <Stack.Screen name="queue" options={{ ...header, headerShown: true, title: t('phone.queue.title') }} />
          </Stack.Protected>
          <Stack.Protected guard={phase === 'unpaired'}>
            <Stack.Screen name="pair" />
          </Stack.Protected>
        </Stack>
      </NavigationTheme>
    </View>
  );
}

export default function RootLayout() {
  return (
    <ThemeProvider>
      <DeviceProvider>
        <LockProvider>
          <PlanningPromptsProvider>
            <TriageProvider>
              <LensProvider>
                <RecordMenuProvider>
                  <Navigation />
                  <ShareReceiver />
                </RecordMenuProvider>
              </LensProvider>
            </TriageProvider>
          </PlanningPromptsProvider>
        </LockProvider>
      </DeviceProvider>
    </ThemeProvider>
  );
}
