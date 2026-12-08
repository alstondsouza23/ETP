import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  type TextInputProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { AbhedyaColors } from '@/constants/Colors';
import { FontSize, FontWeight, Radii, Spacing, MinTouchTarget } from '@/constants/Theme';

export interface InputFieldProps extends TextInputProps {
  label: string;
  error?: string;
  helperText?: string;
  prefix?: string | React.ReactNode;
  rightSlot?: React.ReactNode;
  required?: boolean;
  containerStyle?: StyleProp<ViewStyle>;
}

export function InputField({
  label,
  error,
  helperText,
  prefix,
  rightSlot,
  required,
  containerStyle,
  style,
  onFocus,
  onBlur,
  editable = true,
  ...rest
}: InputFieldProps) {
  const [isFocused, setIsFocused] = useState(false);

  return (
    <View style={[styles.container, containerStyle]}>
      {/* Label Row */}
      <View style={styles.labelRow}>
        <Text style={styles.label}>
          {label}
          {required ? <Text style={styles.requiredStar}> *</Text> : null}
        </Text>
      </View>

      {/* Input Box */}
      <View
        style={[
          styles.inputContainer,
          isFocused && styles.inputFocused,
          Boolean(error) && styles.inputError,
          !editable && styles.inputDisabled,
        ]}
      >
        {prefix ? (
          typeof prefix === 'string' ? (
            <View style={styles.prefixWrapper}>
              <Text style={styles.prefixText}>{prefix}</Text>
              <View style={styles.prefixDivider} />
            </View>
          ) : (
            prefix
          )
        ) : null}

        <TextInput
          style={[styles.input, style]}
          placeholderTextColor={AbhedyaColors.textDisabled}
          editable={editable}
          onFocus={(e) => {
            setIsFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setIsFocused(false);
            onBlur?.(e);
          }}
          accessibilityLabel={label}
          accessibilityRole="text"
          {...rest}
        />

        {rightSlot ? <View style={styles.rightSlotWrapper}>{rightSlot}</View> : null}
      </View>

      {/* Feedback Messages */}
      {error ? (
        <Text style={styles.errorText} accessibilityRole="alert">
          {error}
        </Text>
      ) : helperText ? (
        <Text style={styles.helperText}>{helperText}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginBottom: Spacing.base,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: Spacing.xs,
  },
  label: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.textPrimary,
  },
  requiredStar: {
    color: AbhedyaColors.emergencyRed,
    fontWeight: FontWeight.bold,
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: AbhedyaColors.surface,
    borderWidth: 1.5,
    borderColor: AbhedyaColors.border,
    borderRadius: Radii.lg,
    minHeight: MinTouchTarget + 4,
    paddingHorizontal: Spacing.md,
  },
  inputFocused: {
    borderColor: AbhedyaColors.primaryNavy,
  },
  inputError: {
    borderColor: AbhedyaColors.emergencyRed,
    backgroundColor: '#FFF7F7',
  },
  inputDisabled: {
    backgroundColor: AbhedyaColors.surfaceElevated,
    borderColor: AbhedyaColors.borderLight,
  },
  prefixWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: Spacing.sm,
  },
  prefixText: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.textPrimary,
  },
  prefixDivider: {
    width: 1,
    height: 20,
    backgroundColor: AbhedyaColors.border,
    marginLeft: Spacing.sm,
  },
  input: {
    flex: 1,
    fontSize: FontSize.base,
    color: AbhedyaColors.textPrimary,
    paddingVertical: Spacing.sm,
  },
  rightSlotWrapper: {
    marginLeft: Spacing.sm,
  },
  errorText: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.emergencyRed,
    fontWeight: FontWeight.medium,
    marginTop: Spacing.xs,
    paddingHorizontal: 2,
  },
  helperText: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
    marginTop: Spacing.xs,
    paddingHorizontal: 2,
  },
});
