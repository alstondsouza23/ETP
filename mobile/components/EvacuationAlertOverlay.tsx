/**
 * Full-screen red notice for a new EVACUATION alert. Shown over every tab until the
 * citizen acknowledges it (acknowledgements are remembered on the device).
 */
import React, { useState } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView } from 'react-native';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AbhedyaColors } from '@/constants/Colors';
import { FontSize, FontWeight, Radii, Shadows, Spacing } from '@/constants/Theme';
import { icon } from '@/constants/Icons';
import { useCitizen } from '@/hooks/useCitizen';
import { timeAgo } from '@/utils/format';

export function EvacuationAlertOverlay() {
  const insets = useSafeAreaInsets();
  const { evacuationAlert, acknowledgeEvacuation, markSafe, myPersonId } = useCitizen();
  const [safeMessage, setSafeMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!evacuationAlert) return null;

  const goToShelters = () => {
    acknowledgeEvacuation();
    router.push('/(tabs)/safety');
  };

  const goToSos = () => {
    acknowledgeEvacuation();
    router.push('/sos');
  };

  const imSafe = async () => {
    if (!myPersonId || busy) return;
    setBusy(true);
    const outcome = await markSafe(myPersonId);
    setBusy(false);
    setSafeMessage(outcome.message);
  };

  return (
    <View style={[styles.backdrop, { paddingTop: insets.top + Spacing.base, paddingBottom: insets.bottom + Spacing.base }]}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.card} accessibilityRole="alert" accessibilityLiveRegion="assertive">
          <View style={styles.headerRow}>
            <SymbolView
              name={icon('exclamationmark.triangle.fill', 'warning', 'warning')}
              tintColor={AbhedyaColors.textOnRed}
              size={30}
            />
            <Text style={styles.kicker}>EVACUATION ORDER</Text>
          </View>
          <Text style={styles.title}>{evacuationAlert.title}</Text>
          <Text style={styles.message}>{evacuationAlert.message}</Text>
          {evacuationAlert.reason ? (
            <Text style={styles.reason}>
              <Text style={styles.reasonLabel}>Why: </Text>
              {evacuationAlert.reason}
            </Text>
          ) : null}
          <Text style={styles.meta}>
            {evacuationAlert.zoneName ? `${evacuationAlert.zoneName} · ` : ''}
            Issued {timeAgo(evacuationAlert.sentAt)}
          </Text>

          {safeMessage ? <Text style={styles.safeMessage}>{safeMessage}</Text> : null}

          <Pressable
            onPress={goToShelters}
            style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
            accessibilityRole="button"
          >
            <Text style={styles.primaryBtnText}>Find nearest shelter</Text>
          </Pressable>
          <View style={styles.row}>
            <Pressable
              onPress={imSafe}
              disabled={busy || !myPersonId}
              style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
              accessibilityRole="button"
            >
              <Text style={styles.secondaryBtnText}>{busy ? 'Sending…' : "I'm Safe"}</Text>
            </Pressable>
            <Pressable
              onPress={goToSos}
              style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
              accessibilityRole="button"
            >
              <Text style={styles.secondaryBtnText}>I need help (SOS)</Text>
            </Pressable>
          </View>
          <Pressable onPress={acknowledgeEvacuation} accessibilityRole="button" style={styles.dismiss}>
            <Text style={styles.dismissText}>I understand, close</Text>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
    paddingHorizontal: Spacing.base,
    zIndex: 1000,
    elevation: 1000,
  },
  scroll: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  card: {
    backgroundColor: AbhedyaColors.emergencyRed,
    borderRadius: Radii.xl,
    padding: Spacing.xl,
    gap: Spacing.md,
    ...Shadows.lg,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  kicker: {
    color: AbhedyaColors.textOnRed,
    fontSize: FontSize.sm,
    fontWeight: FontWeight.extrabold,
    letterSpacing: 1.5,
  },
  title: {
    color: AbhedyaColors.textOnRed,
    fontSize: FontSize.xl,
    fontWeight: FontWeight.extrabold,
    lineHeight: FontSize.xl * 1.2,
  },
  message: {
    color: AbhedyaColors.textOnRed,
    fontSize: FontSize.base,
    lineHeight: FontSize.base * 1.5,
  },
  reason: {
    color: 'rgba(255,255,255,0.9)',
    fontSize: FontSize.sm,
    lineHeight: FontSize.sm * 1.5,
    backgroundColor: 'rgba(0,0,0,0.15)',
    padding: Spacing.sm,
    borderRadius: Radii.md,
  },
  reasonLabel: {
    fontWeight: FontWeight.bold,
  },
  meta: {
    color: 'rgba(255,255,255,0.8)',
    fontSize: FontSize.xs,
  },
  safeMessage: {
    color: AbhedyaColors.textOnRed,
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    backgroundColor: 'rgba(255,255,255,0.15)',
    padding: Spacing.sm,
    borderRadius: Radii.md,
  },
  primaryBtn: {
    backgroundColor: AbhedyaColors.surface,
    borderRadius: Radii.lg,
    paddingVertical: Spacing.md,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    color: AbhedyaColors.emergencyRed,
    fontSize: FontSize.base,
    fontWeight: FontWeight.extrabold,
  },
  row: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  secondaryBtn: {
    flex: 1,
    borderRadius: Radii.lg,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.85)',
    paddingVertical: Spacing.md,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    color: AbhedyaColors.textOnRed,
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.85,
  },
  dismiss: {
    alignItems: 'center',
    paddingVertical: Spacing.xs,
  },
  dismissText: {
    color: 'rgba(255,255,255,0.85)',
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    textDecorationLine: 'underline',
  },
});
