import React from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { SymbolView } from 'expo-symbols';

import { AbhedyaColors } from '@/constants/Colors';
import { FontSize, FontWeight, Radii, Shadows, Spacing } from '@/constants/Theme';
import { icon } from '@/constants/Icons';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { callNumber, formatDistance, openInMaps } from '@/utils/format';

export interface ShelterCardData {
  id: string;
  name: string;
  address: string | null;
  lat: number;
  lng: number;
  capacity: number;
  available: number;
  hasMedic: boolean;
  distanceM: number | null;
  status?: string;
  facilities?: string[];
  contactPhone?: string | null;
}

function facilityLabel(f: string): string {
  return f.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

/** Shelter with availability, medic badge and tap-to-navigate. */
export function ShelterCard({ shelter, distanceLabel }: { shelter: ShelterCardData; distanceLabel?: string }) {
  const free = Math.max(0, shelter.available);
  const ratio = shelter.capacity > 0 ? Math.min(1, free / shelter.capacity) : 0;
  const full = free <= 0 || shelter.status === 'FULL';
  const barColor = full ? AbhedyaColors.emergencyRed : ratio < 0.25 ? AbhedyaColors.warningAmber : AbhedyaColors.safeGreen;
  const distance = formatDistance(shelter.distanceM);

  return (
    <Pressable
      onPress={() => void openInMaps({ lat: shelter.lat, lng: shelter.lng }, shelter.name)}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`${shelter.name}. ${full ? 'Full' : `${free} spaces free`}. Open directions.`}
    >
      <View style={styles.headerRow}>
        <View style={styles.iconBox}>
          <SymbolView name={icon('building.2.fill', 'apartment', 'apartment')} tintColor={AbhedyaColors.primaryNavy} size={20} />
        </View>
        <View style={styles.titleGroup}>
          <Text style={styles.name}>{shelter.name}</Text>
          {shelter.address ? <Text style={styles.address}>{shelter.address}</Text> : null}
        </View>
        {distance ? (
          <View style={styles.distancePill}>
            <Text style={styles.distanceText}>{distance}</Text>
            {distanceLabel ? <Text style={styles.distanceSub}>{distanceLabel}</Text> : null}
          </View>
        ) : null}
      </View>

      <View style={styles.capacityRow}>
        <View style={styles.barTrack}>
          <View style={[styles.barFill, { width: `${Math.round(ratio * 100)}%`, backgroundColor: barColor }]} />
        </View>
        <Text style={[styles.capacityText, full && { color: AbhedyaColors.emergencyRed }]}>
          {full ? 'Full' : `${free} of ${shelter.capacity} spaces free`}
        </Text>
      </View>

      <View style={styles.badges}>
        {shelter.hasMedic ? <StatusBadge variant="safe" label="Medic on site" /> : null}
        {(shelter.facilities ?? []).slice(0, 4).map((f) => (
          <View key={f} style={styles.facility}>
            <Text style={styles.facilityText}>{facilityLabel(f)}</Text>
          </View>
        ))}
      </View>

      <View style={styles.footer}>
        <View style={styles.footerAction}>
          <SymbolView name={icon('arrow.triangle.turn.up.right.diamond.fill', 'directions', 'directions')} tintColor={AbhedyaColors.infoBlue} size={14} />
          <Text style={styles.footerText}>Directions</Text>
        </View>
        {shelter.contactPhone ? (
          <Pressable
            onPress={() => void callNumber(shelter.contactPhone!)}
            accessibilityRole="button"
            accessibilityLabel={`Call ${shelter.name}`}
            hitSlop={8}
            style={styles.footerAction}
          >
            <SymbolView name={icon('phone.fill', 'call', 'call')} tintColor={AbhedyaColors.infoBlue} size={14} />
            <Text style={styles.footerText}>Call</Text>
          </Pressable>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: AbhedyaColors.surface,
    borderRadius: Radii.lg,
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
    padding: Spacing.base,
    gap: Spacing.sm,
    marginBottom: Spacing.md,
    ...Shadows.sm,
  },
  pressed: { opacity: 0.9 },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
  },
  iconBox: {
    width: 36,
    height: 36,
    borderRadius: Radii.md,
    backgroundColor: AbhedyaColors.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleGroup: { flex: 1, gap: 2 },
  name: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.textPrimary,
  },
  address: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
  },
  distancePill: {
    alignItems: 'flex-end',
  },
  distanceText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.primaryNavy,
  },
  distanceSub: {
    fontSize: 10,
    color: AbhedyaColors.textDisabled,
  },
  capacityRow: {
    gap: 4,
  },
  barTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: AbhedyaColors.surfaceElevated,
    overflow: 'hidden',
  },
  barFill: {
    height: 6,
    borderRadius: 3,
  },
  capacityText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.textSecondary,
  },
  badges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.xs,
  },
  facility: {
    backgroundColor: AbhedyaColors.surfaceElevated,
    borderRadius: Radii.full,
    paddingVertical: 3,
    paddingHorizontal: Spacing.sm,
  },
  facilityText: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
  },
  footer: {
    flexDirection: 'row',
    gap: Spacing.lg,
    borderTopWidth: 1,
    borderTopColor: AbhedyaColors.borderLight,
    paddingTop: Spacing.sm,
  },
  footerAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  footerText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.infoBlue,
  },
});
