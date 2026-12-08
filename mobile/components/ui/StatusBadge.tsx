import React from 'react';
import { View, Text, StyleSheet } from 'react-native';

import { AbhedyaColors } from '@/constants/Colors';
import { FontSize, FontWeight, Radii, Spacing } from '@/constants/Theme';

type BadgeVariant = 'safe' | 'danger' | 'warning' | 'unknown' | 'info';

interface StatusBadgeProps {
  variant: BadgeVariant;
  label: string;
}

const variantStyles: Record<BadgeVariant, { bg: string; text: string; dot: string }> = {
  safe: {
    bg: AbhedyaColors.safeGreenLight,
    text: AbhedyaColors.safeGreen,
    dot: AbhedyaColors.safeGreen,
  },
  danger: {
    bg: AbhedyaColors.emergencyRedLight,
    text: AbhedyaColors.emergencyRed,
    dot: AbhedyaColors.emergencyRed,
  },
  warning: {
    bg: AbhedyaColors.warningAmberLight,
    text: AbhedyaColors.warningAmber,
    dot: AbhedyaColors.warningAmber,
  },
  info: {
    bg: AbhedyaColors.infoBlueLight,
    text: AbhedyaColors.infoBlue,
    dot: AbhedyaColors.infoBlue,
  },
  unknown: {
    bg: AbhedyaColors.surfaceElevated,
    text: AbhedyaColors.textSecondary,
    dot: AbhedyaColors.textDisabled,
  },
};

export function StatusBadge({ variant, label }: StatusBadgeProps) {
  const colors = variantStyles[variant];

  return (
    <View style={[styles.badge, { backgroundColor: colors.bg }]}>
      <View style={[styles.dot, { backgroundColor: colors.dot }]} />
      <Text style={[styles.label, { color: colors.text }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    paddingVertical: Spacing.xs,
    paddingHorizontal: Spacing.sm,
    borderRadius: Radii.full,
    gap: Spacing.xs,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  label: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.semibold,
    letterSpacing: 0.3,
  },
});
