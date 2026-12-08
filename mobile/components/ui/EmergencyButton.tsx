import React from 'react';
import {
  Pressable,
  Text,
  StyleSheet,
  View,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { AbhedyaColors } from '@/constants/Colors';
import { FontSize, FontWeight, Radii, Spacing, Shadows } from '@/constants/Theme';

interface EmergencyButtonProps extends PressableProps {
  label: string;
  /** Subtitle shown below the label (e.g. "Press & hold to activate") */
  subtitle?: string;
  style?: StyleProp<ViewStyle>;
}

export function EmergencyButton({
  label,
  subtitle,
  style,
  disabled,
  ...rest
}: EmergencyButtonProps) {
  return (
    <Pressable
      style={({ pressed }) => [
        styles.base,
        Shadows.lg,
        pressed && styles.pressed,
        disabled && styles.disabled,
        style,
      ]}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={subtitle}
      {...rest}
    >
      <View style={styles.inner}>
        <Text style={styles.label}>{label}</Text>
        {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    backgroundColor: AbhedyaColors.emergencyRed,
    borderRadius: Radii.xl,
    paddingVertical: Spacing.lg,
    paddingHorizontal: Spacing.xxl,
    minHeight: 64,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.85,
    transform: [{ scale: 0.98 }],
  },
  disabled: {
    backgroundColor: AbhedyaColors.textDisabled,
  },
  inner: {
    alignItems: 'center',
    gap: Spacing.xs,
  },
  label: {
    color: AbhedyaColors.textOnRed,
    fontSize: FontSize.lg,
    fontWeight: FontWeight.extrabold,
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  subtitle: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: FontSize.xs,
    fontWeight: FontWeight.medium,
    letterSpacing: 0.3,
  },
});
