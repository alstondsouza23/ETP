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

interface SecondaryButtonProps extends PressableProps {
  label: string;
  style?: StyleProp<ViewStyle>;
}

export function SecondaryButton({ label, style, disabled, ...rest }: SecondaryButtonProps) {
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
    backgroundColor: AbhedyaColors.surface,
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.xl,
    borderRadius: Radii.lg,
    borderWidth: 1.5,
    borderColor: AbhedyaColors.primaryNavy,
    minHeight: MinTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    backgroundColor: AbhedyaColors.surfaceElevated,
  },
  disabled: {
    borderColor: AbhedyaColors.border,
    backgroundColor: AbhedyaColors.surface,
  },
  label: {
    color: AbhedyaColors.primaryNavy,
    fontSize: FontSize.base,
    fontWeight: FontWeight.semibold,
    letterSpacing: 0.3,
  },
  labelDisabled: {
    color: AbhedyaColors.textDisabled,
  },
});
