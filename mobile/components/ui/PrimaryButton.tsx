import React from 'react';
import {
  Pressable,
  Text,
  StyleSheet,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { AbhedyaColors } from '@/constants/Colors';
import { FontSize, FontWeight, Radii, Spacing, MinTouchTarget } from '@/constants/Theme';

interface PrimaryButtonProps extends PressableProps {
  label: string;
  style?: StyleProp<ViewStyle>;
}

export function PrimaryButton({ label, style, disabled, ...rest }: PrimaryButtonProps) {
  return (
    <Pressable
      style={({ pressed }) => [
        styles.base,
        pressed && styles.pressed,
        disabled && styles.disabled,
        style,
      ]}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      {...rest}
    >
      <Text style={[styles.label, disabled && styles.labelDisabled]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    backgroundColor: AbhedyaColors.primaryNavy,
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.xl,
    borderRadius: Radii.lg,
    minHeight: MinTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    backgroundColor: AbhedyaColors.primaryNavyLight,
    opacity: 0.9,
  },
  disabled: {
    backgroundColor: AbhedyaColors.border,
  },
  label: {
    color: AbhedyaColors.textOnDark,
    fontSize: FontSize.base,
    fontWeight: FontWeight.semibold,
    letterSpacing: 0.3,
  },
  labelDisabled: {
    color: AbhedyaColors.textDisabled,
  },
});
