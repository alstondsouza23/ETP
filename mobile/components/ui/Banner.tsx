import React from 'react';
import { View, Text, StyleSheet, Pressable, type StyleProp, type ViewStyle } from 'react-native';
import { SymbolView } from 'expo-symbols';

import { AbhedyaColors } from '@/constants/Colors';
import { FontSize, FontWeight, Radii, Spacing } from '@/constants/Theme';
import { icon, type SymbolName } from '@/constants/Icons';

type BannerVariant = 'info' | 'success' | 'warning' | 'danger' | 'neutral';

interface BannerProps {
  variant?: BannerVariant;
  title?: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss?: () => void;
  style?: StyleProp<ViewStyle>;
}

const palette: Record<BannerVariant, { bg: string; border: string; fg: string; icon: SymbolName }> = {
  info: {
    bg: AbhedyaColors.infoBlueLight,
    border: '#BAE6FD',
    fg: AbhedyaColors.infoBlue,
    icon: icon('info.circle.fill', 'info', 'info'),
  },
  success: {
    bg: AbhedyaColors.safeGreenLight,
    border: '#86EFAC',
    fg: AbhedyaColors.safeGreen,
    icon: icon('checkmark.circle.fill', 'check_circle', 'check_circle'),
  },
  warning: {
    bg: AbhedyaColors.warningAmberLight,
    border: '#FDE68A',
    fg: '#92400E',
    icon: icon('exclamationmark.triangle.fill', 'warning', 'warning'),
  },
  danger: {
    bg: AbhedyaColors.emergencyRedLight,
    border: '#FECACA',
    fg: AbhedyaColors.emergencyRed,
    icon: icon('exclamationmark.octagon.fill', 'error', 'error'),
  },
  neutral: {
    bg: AbhedyaColors.surfaceElevated,
    border: AbhedyaColors.border,
    fg: AbhedyaColors.textSecondary,
    icon: icon('info.circle', 'info', 'info'),
  },
};

/** Inline notice used instead of native alerts (Alert.alert is a no-op on web). */
export function Banner({ variant = 'info', title, message, actionLabel, onAction, onDismiss, style }: BannerProps) {
  const c = palette[variant];
  return (
    <View
      style={[styles.root, { backgroundColor: c.bg, borderColor: c.border }, style]}
      accessibilityRole="alert"
    >
      <SymbolView name={c.icon} tintColor={c.fg} size={18} />
      <View style={styles.body}>
        {title ? <Text style={[styles.title, { color: c.fg }]}>{title}</Text> : null}
        <Text style={[styles.message, { color: variant === 'neutral' ? AbhedyaColors.textSecondary : c.fg }]}>
          {message}
        </Text>
        {actionLabel && onAction ? (
          <Pressable onPress={onAction} accessibilityRole="button" style={styles.actionBtn}>
            <Text style={[styles.actionText, { color: c.fg }]}>{actionLabel}</Text>
          </Pressable>
        ) : null}
      </View>
      {onDismiss ? (
        <Pressable
          onPress={onDismiss}
          accessibilityRole="button"
          accessibilityLabel="Dismiss"
          hitSlop={10}
          style={styles.dismiss}
        >
          <SymbolView name={icon('xmark', 'close', 'close')} tintColor={c.fg} size={14} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
    borderRadius: Radii.lg,
    borderWidth: 1,
    padding: Spacing.md,
  },
  body: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
  },
  message: {
    fontSize: FontSize.sm,
    lineHeight: FontSize.sm * 1.45,
  },
  actionBtn: {
    alignSelf: 'flex-start',
    marginTop: Spacing.xs,
    paddingVertical: 2,
  },
  actionText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    textDecorationLine: 'underline',
  },
  dismiss: {
    padding: 2,
  },
});
