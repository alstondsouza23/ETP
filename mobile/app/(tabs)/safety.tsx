/**
 * Safety tab — public shelters and hazard guidance.
 *
 * Shelter data comes from GET /api/shelters/public (public information, needs a
 * login). Distances are computed locally from a foreground GPS fix when the citizen
 * has already allowed location access; otherwise the backend's home-based distance
 * from /api/me/status is used. We never ask for coordinates that are not needed.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SymbolView } from 'expo-symbols';

import { AbhedyaColors } from '@/constants/Colors';
import { FontSize, FontWeight, MinTouchTarget, Radii, Spacing } from '@/constants/Theme';
import { icon } from '@/constants/Icons';
import { hazardLabel } from '@/constants/Status';
import { AppHeader } from '@/components/ui/AppHeader';
import { Banner } from '@/components/ui/Banner';
import { ScreenContainer } from '@/components/ui/ScreenContainer';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { StateView } from '@/components/ui/StateView';
import { ShelterCard, type ShelterCardData } from '@/components/ShelterCard';
import { useCitizen } from '@/hooks/useCitizen';
import { citizenApi } from '@/services/citizenApi';
import { errorMessage } from '@/services/api';
import {
  getCurrentLocation,
  getLocationPermission,
  requestLocationPermission,
} from '@/services/location';
import { distanceMeters } from '@/utils/format';
import type { LatLng } from '@/types/citizen';

function hazardSteps(hazard: string | null | undefined): string[] {
  switch (hazard) {
    case 'FLOOD':
      return [
        'Move to higher ground now. Do not walk or drive through floodwater.',
        'Avoid underpasses, riversides and electricity poles.',
        'Take your phone, charger and any medicines with you.',
      ];
    case 'LANDSLIDE':
      return [
        'Leave slopes and valley bottoms. Move sideways, not downhill.',
        'Stay away from cracked ground, tilted trees and damaged walls.',
        'Do not return until the control room says it is safe.',
      ];
    case 'CYCLONE':
      return [
        'Stay indoors in a strong building, away from windows.',
        'Keep away from the coast, trees and loose roofing sheets.',
        'Charge your phone and keep your emergency kit ready.',
      ];
    default:
      return [
        'Follow instructions from the control room and local authorities.',
        'Move to the nearest open shelter if your home is unsafe.',
        'Tell your household you are safe once you reach a safe place.',
      ];
  }
}

export default function SafetyScreen() {
  const { status, refreshStatus } = useCitizen();

  const [shelters, setShelters] = useState<ShelterCardData[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [userLoc, setUserLoc] = useState<LatLng | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationNote, setLocationNote] = useState<string | null>(null);

  const load = useCallback(async (mode: 'initial' | 'refresh' = 'initial') => {
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);
    try {
      const publicShelters = await citizenApi.getPublicShelters();
      setShelters(
        publicShelters
          .filter((s) => s.location != null)
          .map((s) => ({
            id: s.id,
            name: s.name,
            address: s.address,
            lat: s.location!.lat,
            lng: s.location!.lng,
            capacity: s.capacity,
            available: s.available,
            hasMedic: s.hasMedic,
            distanceM: null,
            status: s.status,
            facilities: s.facilities,
            contactPhone: s.contactPhone,
          }))
      );
      setError(null);
    } catch (err) {
      setError(errorMessage(err, 'Could not load the shelter list.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load('initial');
  }, [load]);

  // Only reuse an existing permission: the safety screen must not prompt just for sorting.
  useEffect(() => {
    let cancelled = false;
    void getLocationPermission().then(async (permission) => {
      if (cancelled || permission !== 'granted') return;
      const loc = await getCurrentLocation({ timeoutMs: 5000 });
      if (!cancelled && loc) setUserLoc(loc);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const useMyLocation = async () => {
    setLocating(true);
    setLocationNote(null);
    const permission = await requestLocationPermission();
    if (permission !== 'granted') {
      setLocating(false);
      setLocationNote(
        permission === 'unavailable'
          ? 'Location is not available on this device or browser. Shelters are still listed, sorted by free spaces.'
          : 'Location permission was not granted. You can still see every shelter and open directions from here.'
      );
      return;
    }
    const loc = await getCurrentLocation({ timeoutMs: 8000 });
    setLocating(false);
    if (loc) {
      setUserLoc(loc);
      setLocationNote(null);
    } else {
      setLocationNote('Could not get a GPS fix. Try again near a window or outdoors.');
    }
  };

  const nearbyDistance = useMemo(() => {
    const map = new Map<string, number | null>();
    for (const s of status?.shelters ?? []) map.set(s.id, s.distanceM);
    return map;
  }, [status?.shelters]);

  const orderedShelters = useMemo(() => {
    return shelters
      .map((s) => ({
        ...s,
        distanceM: userLoc ? distanceMeters(userLoc, { lat: s.lat, lng: s.lng }) : nearbyDistance.get(s.id) ?? null,
      }))
      .sort((a, b) => {
        if (a.distanceM != null && b.distanceM != null) return a.distanceM - b.distanceM;
        if (a.distanceM != null) return -1;
        if (b.distanceM != null) return 1;
        return b.available - a.available || a.name.localeCompare(b.name);
      });
  }, [shelters, userLoc, nearbyDistance]);

  const openCount = orderedShelters.filter((s) => s.status !== 'FULL' && s.available > 0).length;
  const freeSpaces = orderedShelters.reduce((sum, s) => sum + Math.max(0, s.available), 0);
  const incident = status?.incident ?? null;

  return (
    <View style={styles.root}>
      <AppHeader
        title="Safety"
        subtitle={
          loading
            ? 'Loading shelters…'
            : `${openCount} shelter${openCount === 1 ? '' : 's'} with space · ${freeSpaces} places free`
        }
        withSafeArea
      />

      <ScreenContainer
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load('refresh');
              void refreshStatus();
            }}
            tintColor={AbhedyaColors.primaryNavy}
          />
        }
      >
        {!incident && status ? (
          <Banner
            variant="success"
            title="No active disaster for your household"
            message="Shelters are listed below in case you need one. Keep your phone charged and your emergency kit ready."
            style={styles.banner}
          />
        ) : null}

        {incident ? (
          <>
            <SectionHeader title={`${hazardLabel(incident.hazardType)} safety steps`} />
            <View style={styles.guidanceCard}>
              <View style={styles.guidanceHeader}>
                <SymbolView
                  name={icon('exclamationmark.triangle.fill', 'warning', 'warning')}
                  tintColor={AbhedyaColors.emergencyRed}
                  size={20}
                />
                <View style={styles.guidanceTitleGroup}>
                  <Text style={styles.guidanceTitle}>{incident.name}</Text>
                  <Text style={styles.guidanceSub}>
                    Active {hazardLabel(incident.hazardType).toLowerCase()} incident
                  </Text>
                </View>
              </View>
              {hazardSteps(incident.hazardType).map((step, index) => (
                <View key={step} style={styles.stepRow}>
                  <View style={styles.stepNumber}>
                    <Text style={styles.stepNumberText}>{index + 1}</Text>
                  </View>
                  <Text style={styles.stepText}>{step}</Text>
                </View>
              ))}
            </View>
          </>
        ) : null}

        <SectionHeader title="Shelters near you" style={styles.shelterHeader} />
        <View style={styles.locationBar}>
          <SymbolView
            name={icon('location.fill', 'location_on', 'location_on')}
            tintColor={userLoc ? AbhedyaColors.safeGreen : AbhedyaColors.textSecondary}
            size={18}
          />
          <View style={styles.locationTextGroup}>
            <Text style={styles.locationTitle}>
              {userLoc
                ? 'Sorted by your current distance'
                : 'Sorted by your registered home distance'}
            </Text>
            <Text style={styles.locationBody}>
              {userLoc
                ? 'Distances are calculated on this phone and are not stored.'
                : 'Tap “Use my location” to sort by where you are now.'}
            </Text>
          </View>
          <Pressable
            onPress={() => void useMyLocation()}
            disabled={locating}
            style={({ pressed }) => [styles.locationBtn, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel="Use my current location to sort shelters"
          >
            <Text style={styles.locationBtnText}>{locating ? 'Locating…' : 'Use my location'}</Text>
          </Pressable>
        </View>

        {locationNote ? (
          <Banner
            variant="info"
            message={locationNote}
            onDismiss={() => setLocationNote(null)}
            style={styles.banner}
          />
        ) : null}

        {error && shelters.length > 0 ? (
          <Banner
            variant="warning"
            title="Could not refresh shelters"
            message={error}
            actionLabel="Try again"
            onAction={() => void load('refresh')}
            style={styles.banner}
          />
        ) : null}

        {loading ? (
          <StateView kind="loading" title="Loading public shelters…" />
        ) : error && shelters.length === 0 ? (
          <StateView
            kind="error"
            title="Could not load shelters"
            message={error}
            actionLabel="Try again"
            onAction={() => void load('initial')}
          />
        ) : orderedShelters.length === 0 ? (
          <StateView
            kind="empty"
            title="No open shelters listed"
            message="No public shelters are currently open in the registry. Call 112 if you need immediate help."
          />
        ) : (
          orderedShelters.map((shelter) => (
            <ShelterCard
              key={shelter.id}
              shelter={shelter}
              distanceLabel={shelter.distanceM != null ? 'away' : undefined}
            />
          ))
        )}

        <View style={styles.noteCard}>
          <SymbolView
            name={icon('phone.fill', 'call', 'call')}
            tintColor={AbhedyaColors.infoBlue}
            size={16}
          />
          <Text style={styles.noteText}>
            Shelter occupancy is updated by shelter staff. If a shelter is full when you arrive,
            ask the desk for the next open shelter or call 112.
          </Text>
        </View>

        <Text style={styles.disclaimer}>
          Public shelter locations are shown to every signed-in citizen. Your own location is only
          used on this screen when you tap “Use my location”.
        </Text>
      </ScreenContainer>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: AbhedyaColors.primaryNavy,
  },
  banner: {
    marginBottom: Spacing.md,
  },
  shelterHeader: {
    marginTop: Spacing.lg,
  },
  guidanceCard: {
    backgroundColor: AbhedyaColors.surface,
    borderRadius: Radii.lg,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderLeftWidth: 4,
    borderLeftColor: AbhedyaColors.emergencyRed,
    padding: Spacing.base,
    gap: Spacing.sm,
    marginBottom: Spacing.lg,
  },
  guidanceHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    marginBottom: Spacing.xs,
  },
  guidanceTitleGroup: { flex: 1 },
  guidanceTitle: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textPrimary,
  },
  guidanceSub: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.emergencyRed,
    fontWeight: FontWeight.medium,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
  },
  stepNumber: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: AbhedyaColors.emergencyRedLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  stepNumberText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.emergencyRed,
  },
  stepText: {
    flex: 1,
    fontSize: FontSize.sm,
    color: AbhedyaColors.textPrimary,
    lineHeight: FontSize.sm * 1.5,
  },
  locationBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    backgroundColor: AbhedyaColors.surface,
    borderRadius: Radii.lg,
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
    padding: Spacing.md,
    marginBottom: Spacing.base,
  },
  locationTextGroup: { flex: 1, gap: 2 },
  locationTitle: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.textPrimary,
  },
  locationBody: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
    lineHeight: FontSize.xs * 1.45,
  },
  locationBtn: {
    borderWidth: 1.5,
    borderColor: AbhedyaColors.primaryNavy,
    borderRadius: Radii.md,
    paddingVertical: Spacing.xs,
    paddingHorizontal: Spacing.sm,
    minHeight: MinTouchTarget - 8,
    justifyContent: 'center',
  },
  locationBtnText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.primaryNavy,
  },
  pressed: { opacity: 0.85 },
  noteCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
    backgroundColor: AbhedyaColors.infoBlueLight,
    borderRadius: Radii.md,
    padding: Spacing.base,
    marginTop: Spacing.md,
  },
  noteText: {
    flex: 1,
    fontSize: FontSize.xs,
    color: AbhedyaColors.infoBlue,
    lineHeight: FontSize.xs * 1.55,
  },
  disclaimer: {
    marginTop: Spacing.md,
    fontSize: FontSize.xs,
    color: AbhedyaColors.textDisabled,
    lineHeight: FontSize.xs * 1.6,
    textAlign: 'center',
  },
});
