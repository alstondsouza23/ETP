import React from 'react';
import {
  ScrollView,
  View,
  StyleSheet,
  type ScrollViewProps,
  type ViewStyle,
  type StyleProp,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AbhedyaColors } from '@/constants/Colors';
import { Spacing } from '@/constants/Theme';

interface ScreenContainerProps extends ScrollViewProps {
  /** Whether to render as a plain non-scrollable View instead */
  scrollable?: boolean;
  /** Additional style on the outer wrapper */
  outerStyle?: StyleProp<ViewStyle>;
}

export function ScreenContainer({
  children,
  scrollable = true,
  outerStyle,
  style,
  ...rest
}: ScreenContainerProps) {
  const insets = useSafeAreaInsets();
  const bottomPadding = insets.bottom + Spacing.xl;

  if (!scrollable) {
    return (
      <View style={[styles.outer, outerStyle]}>
        <View style={[styles.inner, { paddingBottom: bottomPadding }, style as ViewStyle]}>
          {children}
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.outer, outerStyle]}>
      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: bottomPadding },
        ]}
        showsVerticalScrollIndicator={false}
        {...rest}
      >
        {children}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    flex: 1,
    backgroundColor: AbhedyaColors.background,
  },
  scroll: {
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.lg,
  },
  inner: {
    flex: 1,
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.lg,
  },
});
