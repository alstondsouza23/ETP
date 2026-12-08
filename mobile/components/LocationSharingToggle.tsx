import React, { useState } from 'react';
import { View, Text, StyleSheet, Switch, Pressable } from 'react-native';
import { SymbolView } from 'expo-symbols';

import { AbhedyaColors } from '@/constants/Colors';
import { FontSize, FontWeight, Radii, Spacing } from '@/constants/Theme';
import { icon } from '@/constants/Icons';
import { useCitizen } from '@/hooks/useCitizen';
import { timeAgo } from '@/utils/format';

/** "Share my location with rescuers" switch. Sends now and every 5 minutes while the app is open. */
export function LocationSharingToggle({ compact = false }: { compact?: boolean }) {
  const { locationSharing, setLocationSharing, shareLocationNow, myPersonId } = useCitizen();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onToggle = async (next: boolean) => {
    setBusy(true);
    setError(null);
    const problem = await setLocationSharing(next);
    setBusy(false);
    if (problem) setError(problem);
  };

  const detail = error
    ? error
    : !locationSharing.enabled
      ? 'Off. Rescuers will use your registered home address.'
      : locationSharing.sending
        ? 'Sending your location…'
        : locationSharing.lastError
          ? locationSharing.lastError
          : locationSharing.lastSentAt
            ? `On. Last shared ${timeAgo(locationSharing.lastSentAt)}. Updates every 5 min while the app is open.`
            : 'On. Updates every 5 minutes while the app is open.';

  const isProblem = Boolean(error || (locationSharing.enabled && locationSharing.lastError));

  return (
    <View style={[styles.root, compact && styles.compact]}>
      <SymbolView
        name={icon('location.fill', 'my_location', 'my_location')}
        tintColor={locationSharing.enabled ? AbhedyaColors.safeGreen : AbhedyaColors.textSecondary}
        size={18}
      />
      <View style={styles.textGroup}>
        <Text style={styles.label}>Share my live location</Text>
        <Text style={[styles.detail, isProblem && styles.detailError]}>{detail}</Text>
        {locationSharing.enabled && !locationSharing.sending ? (
          <Pressable onPress={() => void shareLocationNow()} accessibilityRole="button" hitSlop={6}>
            <Text style={styles.link}>Share now</Text>
          </Pressable>
        ) : null}
      </View>
      <Switch
        value={locationSharing.enabled}
        onValueChange={onToggle}
        disabled={busy || !myPersonId}
        trackColor={{ false: AbhedyaColors.border, true: AbhedyaColors.safeGreen }}
        thumbColor={AbhedyaColors.surface}
        accessibilityLabel="Share my live location with rescuers"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    backgroundColor: AbhedyaColors.surface,
    borderRadius: Radii.lg,
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
    padding: Spacing.md,
  },
  compact: {
    borderWidth: 0,
    padding: 0,
    backgroundColor: 'transparent',
  },
  textGroup: {
    flex: 1,
    gap: 2,
  },
  label: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.textPrimary,
  },
  detail: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
    lineHeight: FontSize.xs * 1.5,
  },
  detailError: {
    color: AbhedyaColors.warningAmber,
  },
  link: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.primaryNavy,
    textDecorationLine: 'underline',
    marginTop: 2,
  },
});
