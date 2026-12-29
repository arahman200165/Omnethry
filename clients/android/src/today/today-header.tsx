import { fontSize, spacing } from '@omnethry/design';
import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AddButton } from '../capture/composer-context';
import { useOwner } from '../format';
import { HostIndicator } from '../host-status';
import { t } from '../i18n';
import { Logo } from '../logo';
import { day, shortDay, weekdayName } from '../records/dates';
import { Text, type } from '../text';
import { useTheme } from '../theme';
import { IconButton } from '../ui';

/** Today's own header: the mark, the day as a heading, and the way to search and to add. */
export function TodayHeader({ date, today, children }: { date?: string; today?: string; children?: ReactNode }) {
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const region = useOwner()?.region;

  return (
    <View style={[own.header, { paddingTop: insets.top + spacing.xs }]}>
      <View style={own.row}>
        <Logo size={32} />
        <Text
          accessibilityRole="header"
          accessibilityLabel={date ? day(date, region) : t('nav.today')}
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[type.heading, own.title, { color: colors.text }]}
        >
          {date && today ? (
            <>
              {weekdayName(date, region)}{' '}
              <Text style={[type.heading, { color: colors.textMuted }]}>{shortDay(date, today, region)}</Text>
            </>
          ) : (
            t('nav.today')
          )}
        </Text>
        <IconButton
          icon="search"
          label={t('search.title')}
          onPress={() => router.push({ pathname: '/library', params: { view: 'search' } })}
        />
        <AddButton />
      </View>
      <View style={own.under}>
        <HostIndicator />
        {children}
      </View>
    </View>
  );
}

const own = StyleSheet.create({
  header: { paddingHorizontal: spacing.m, gap: spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.s },
  title: { flex: 1, fontSize: fontSize.heading - 2 },
  under: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' },
});
