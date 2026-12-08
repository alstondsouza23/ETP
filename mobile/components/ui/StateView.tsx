import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { AbhedyaColors } from '@/constants/Colors';
import { FontSize, FontWeight, Radii, Spacing } from '@/constants/Theme';
import { SecondaryButton } from './SecondaryButton';

/** Loading / empty / error placeholder for a list or a section. */
export function StateView({
  kind,
  title,
  message,
  actionLabel,
  onAction,
  style,
}: {
  kind: 'loading' | 'empty' | 'error';
  title?: string;
  message?: string;
  actionLabel?: string;
  onAction?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.root, kind === 'error' && styles.error, style]}>
      {kind === 'loading' ? <ActivityIndicator color={AbhedyaColors.primaryNavy} /> : null}
      {title ? <Text style={[styles.title, kind === 'error' && styles.errorText]}>{title}</Text> : null}
      {message ? <Text style={styles.message}>{message}</Text> : null}
      {actionLabel && onAction ? (
        <SecondaryButton label={actionLabel} onPress={onAction} style={styles.action} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    alignItems: 'center',
    gap: Spacing.xs,
    padding: Spacing.lg,
    borderRadius: Radii.lg,
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
    borderStyle: 'dashed',
    backgroundColor: AbhedyaColors.surface,
  },
  error: {
    borderStyle: 'solid',
    borderColor: '#FECACA',
    backgroundColor: '#FFF7F7',
  },
  title: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.textPrimary,
    textAlign: 'center',
  },
  errorText: {
    color: AbhedyaColors.emergencyRed,
  },
  message: {
    fontSize: FontSize.sm,
    color: AbhedyaColors.textSecondary,
    textAlign: 'center',
    lineHeight: FontSize.sm * 1.5,
  },
  action: {
    marginTop: Spacing.sm,
    alignSelf: 'stretch',
  },
});
