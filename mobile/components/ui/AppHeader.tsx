import React from 'react';
import { View, Text, StyleSheet, type ViewProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AbhedyaColors } from '@/constants/Colors';
import { FontSize, FontWeight, Spacing, Shadows } from '@/constants/Theme';

interface AppHeaderProps extends ViewProps {
  /** Main title / greeting text */
  title: string;
  /** Optional subtitle shown below the title */
  subtitle?: string;
  /** Optional element rendered on the right side (e.g. notification icon) */
  rightSlot?: React.ReactNode;
  /** Whether to include top safe-area padding (default true) */
  withSafeArea?: boolean;
}

export function AppHeader({
  title,
  subtitle,
  rightSlot,
  withSafeArea = true,
  style,
  ...rest
}: AppHeaderProps) {
  const insets = useSafeAreaInsets();

  return (
    <View
      style={[
        styles.container,
        withSafeArea && { paddingTop: insets.top + Spacing.md },
        style,
      ]}
      {...rest}
    >
      <View style={styles.textGroup}>
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={styles.subtitle} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {rightSlot ? <View style={styles.rightSlot}>{rightSlot}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    backgroundColor: AbhedyaColors.primaryNavy,
    paddingHorizontal: Spacing.xl,
    paddingBottom: Spacing.lg,
    // subtle bottom shadow on iOS only; Android uses elevation
    shadowColor: '#172B4D',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 4,
  },
  textGroup: {
    flex: 1,
    gap: Spacing.xs,
  },
  title: {
    color: AbhedyaColors.textOnDark,
    fontSize: FontSize.xl,
    fontWeight: FontWeight.bold,
    letterSpacing: 0.2,
  },
  subtitle: {
    color: 'rgba(255,255,255,0.72)',
    fontSize: FontSize.sm,
    fontWeight: FontWeight.regular,
  },
  rightSlot: {
    marginLeft: Spacing.base,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
