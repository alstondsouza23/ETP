import React from 'react';
import { View, Text, StyleSheet, type ViewProps } from 'react-native';

import { AbhedyaColors } from '@/constants/Colors';
import { FontSize, FontWeight, Spacing } from '@/constants/Theme';

interface SectionHeaderProps extends ViewProps {
  title: string;
  /** Optional right-aligned action label */
  action?: string;
  onActionPress?: () => void;
}

export function SectionHeader({ title, action, onActionPress, style, ...rest }: SectionHeaderProps) {
  return (
    <View style={[styles.row, style]} {...rest}>
      <Text style={styles.title}>{title}</Text>
      {action ? (
        <Text
          style={styles.action}
          onPress={onActionPress}
          accessibilityRole="button"
        >
          {action}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: Spacing.sm,
  },
  title: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  action: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.primaryNavy,
  },
});
