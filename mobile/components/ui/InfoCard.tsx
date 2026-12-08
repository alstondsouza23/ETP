import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  type ViewProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { AbhedyaColors } from '@/constants/Colors';
import { FontSize, FontWeight, Radii, Spacing, Shadows } from '@/constants/Theme';

interface InfoCardProps extends ViewProps {
  /** Bold card title */
  title: string;
  /** Optional body text */
  body?: string;
  /** Optional element in the top-right corner (e.g. StatusBadge) */
  badge?: React.ReactNode;
  /** Optional icon element rendered to the left of the title */
  icon?: React.ReactNode;
  /** Optional footer element */
  footer?: React.ReactNode;
  /** If provided, card becomes pressable */
  onPress?: () => void;
  /** Override card surface colour */
  surfaceColor?: string;
  style?: StyleProp<ViewStyle>;
}

export function InfoCard({
  title,
  body,
  badge,
  icon,
  footer,
  onPress,
  surfaceColor,
  style,
  ...rest
}: InfoCardProps) {
  const content = (
    <View style={[styles.card, surfaceColor ? { backgroundColor: surfaceColor } : null, style]} {...rest}>
      {/* Header row */}
      <View style={styles.headerRow}>
        {icon ? <View style={styles.iconSlot}>{icon}</View> : null}
        <View style={styles.titleGroup}>
          <Text style={styles.title}>{title}</Text>
          {body ? <Text style={styles.body}>{body}</Text> : null}
        </View>
        {badge ? <View style={styles.badgeSlot}>{badge}</View> : null}
      </View>
      {footer ? <View style={styles.footer}>{footer}</View> : null}
    </View>
  );

  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        style={({ pressed }) => [pressed && styles.cardPressed]}
        accessibilityRole="button"
      >
        {content}
      </Pressable>
    );
  }

  return content;
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: AbhedyaColors.surface,
    borderRadius: Radii.lg,
    padding: Spacing.base,
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
    ...Shadows.sm,
  },
  cardPressed: {
    opacity: 0.92,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
  },
  iconSlot: {
    marginTop: 2,
  },
  titleGroup: {
    flex: 1,
    gap: Spacing.xs,
  },
  title: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.textPrimary,
  },
  body: {
    fontSize: FontSize.sm,
    color: AbhedyaColors.textSecondary,
    lineHeight: FontSize.sm * 1.55,
  },
  badgeSlot: {
    marginLeft: Spacing.xs,
  },
  footer: {
    marginTop: Spacing.md,
    paddingTop: Spacing.md,
    borderTopWidth: 1,
    borderTopColor: AbhedyaColors.borderLight,
  },
});
