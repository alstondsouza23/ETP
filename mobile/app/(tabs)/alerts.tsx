/**
 * Alerts tab — real advisories and evacuation orders for the citizen's zones.
 *
 * Source of truth is CitizenProvider: GET /api/me/alerts on load plus live `alert`
 * socket events (deduplicated by id). The provider also drives the full-screen
 * evacuation overlay, so this screen only lists and explains the alerts.
 */
import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { SymbolView } from 'expo-symbols';

import { AbhedyaColors } from '@/constants/Colors';
import { FontSize, FontWeight, MinTouchTarget, Radii, Shadows, Spacing } from '@/constants/Theme';
import { icon, type SymbolName } from '@/constants/Icons';
import { hazardLabel, riskTierStyle } from '@/constants/Status';
import { AppHeader } from '@/components/ui/AppHeader';
import { Banner } from '@/components/ui/Banner';
import { ScreenContainer } from '@/components/ui/ScreenContainer';
import { StateView } from '@/components/ui/StateView';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useCitizen } from '@/hooks/useCitizen';
import { timeAgo } from '@/utils/format';
import type { CitizenAlert } from '@/types/citizen';

type Filter = 'ALL' | 'EVACUATION' | 'ADVISORY';

const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: 'ALL', label: 'All' },
  { key: 'EVACUATION', label: 'Evacuation' },
  { key: 'ADVISORY', label: 'Advisories' },
];

function alertBadge(alert: CitizenAlert): {
  variant: 'safe' | 'danger' | 'warning' | 'info';
  label: string;
} {
  switch (alert.kind) {
    case 'EVACUATION':
      return { variant: 'danger', label: 'Evacuation order' };
    case 'ADVISORY':
      return { variant: 'warning', label: 'Advisory' };
    case 'STANDBY':
      return { variant: 'warning', label: 'Standby' };
    case 'ALL_CLEAR':
      return { variant: 'safe', label: 'All clear' };
    case 'MANUAL':
      return { variant: 'info', label: 'Notice' };
    default:
      return { variant: 'info', label: 'Alert' };
  }
}

function guidanceFor(alert: CitizenAlert): string {
  switch (alert.kind) {
    case 'EVACUATION':
      return 'Leave the area now if it is safe to do so. Use the nearest shelter and check in there so rescuers know you are safe.';
    case 'ADVISORY':
      return 'Stay alert. Avoid the affected area, keep your phone charged and follow instructions from local authorities.';
    case 'STANDBY':
      return 'Be ready to leave. Pack essentials, keep your phone on and wait for an evacuation order.';
    case 'ALL_CLEAR':
      return 'The immediate danger has passed. Keep following official instructions before returning home.';
    default:
      return 'Read the message carefully and follow instructions from the control room.';
  }
}

function alertIcon(alert: CitizenAlert): SymbolName {
  if (alert.kind === 'EVACUATION') return icon('figure.run', 'directions_run', 'directions_run');
  if (alert.kind === 'ALL_CLEAR') return icon('checkmark.shield.fill', 'verified_user', 'verified_user');
  switch (alert.hazardType) {
    case 'FLOOD':
      return icon('drop.fill', 'water_drop', 'water_drop');
    case 'LANDSLIDE':
      return icon('mountain.2.fill', 'landscape', 'landscape');
    case 'CYCLONE':
      return icon('wind', 'air', 'air');
    default:
      return icon('exclamationmark.triangle.fill', 'warning', 'warning');
  }
}

export default function AlertsScreen() {
  const {
    alerts,
    alertsLoading,
    alertsError,
    refreshAlerts,
    markAlertsSeen,
    unseenAlertCount,
    isOnline,
    liveConnected,
  } = useCitizen();
  const [filter, setFilter] = useState<Filter>('ALL');

  // Visiting the tab counts as reading the alerts (also clears the Home badge).
  useFocusEffect(
    useCallback(() => {
      markAlertsSeen();
    }, [markAlertsSeen])
  );

  // Belt and braces: the socket handler already replaces by id, but a late REST
  // response could in theory overlap a live event, so collapse by id once more.
  const uniqueAlerts = useMemo(() => {
    const byId = new Map<string, CitizenAlert>();
    for (const alert of alerts) if (!byId.has(alert.id)) byId.set(alert.id, alert);
    return [...byId.values()];
  }, [alerts]);

  const evacuationCount = uniqueAlerts.filter((a) => a.kind === 'EVACUATION').length;
  const advisoryCount = uniqueAlerts.filter((a) => a.kind === 'ADVISORY').length;

  const visibleAlerts = useMemo(() => {
    if (filter === 'ALL') return uniqueAlerts;
    return uniqueAlerts.filter((a) => a.kind === filter);
  }, [filter, uniqueAlerts]);

  const counts: Record<Filter, number> = {
    ALL: uniqueAlerts.length,
    EVACUATION: evacuationCount,
    ADVISORY: advisoryCount,
  };

  const subtitle =
    uniqueAlerts.length === 0
      ? 'No alerts for your area'
      : `${uniqueAlerts.length} alert${uniqueAlerts.length === 1 ? '' : 's'}${
          unseenAlertCount > 0 ? ` · ${unseenAlertCount} new` : ''
        }`;

  return (
    <View style={styles.root}>
      <AppHeader title="Alerts" subtitle={subtitle} withSafeArea />

      <ScreenContainer
        refreshControl={
          <RefreshControl
            refreshing={alertsLoading && uniqueAlerts.length > 0}
            onRefresh={() => void refreshAlerts()}
            tintColor={AbhedyaColors.primaryNavy}
          />
        }
      >
        {!isOnline ? (
          <Banner
            variant="warning"
            title="You are offline"
            message="Showing alerts received earlier. New alerts will appear when the connection returns."
            style={styles.banner}
          />
        ) : null}

        {alertsError && uniqueAlerts.length > 0 ? (
          <Banner
            variant="warning"
            title="Could not refresh alerts"
            message={alertsError}
            actionLabel="Try again"
            onAction={() => void refreshAlerts()}
            style={styles.banner}
          />
        ) : null}

        <View style={styles.filterRow} accessibilityRole="tablist">
          {FILTERS.map((item) => {
            const selected = filter === item.key;
            return (
              <Pressable
                key={item.key}
                onPress={() => setFilter(item.key)}
                style={({ pressed }) => [
                  styles.filterChip,
                  selected && styles.filterChipSelected,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="tab"
                accessibilityLabel={`${item.label}, ${counts[item.key]} alerts`}
                accessibilityState={{ selected }}
              >
                <Text style={[styles.filterText, selected && styles.filterTextSelected]}>
                  {item.label}
                </Text>
                <View style={[styles.filterCount, selected && styles.filterCountSelected]}>
                  <Text
                    style={[styles.filterCountText, selected && styles.filterCountTextSelected]}
                  >
                    {counts[item.key]}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>

        {alertsLoading && uniqueAlerts.length === 0 ? (
          <StateView kind="loading" title="Loading alerts…" />
        ) : alertsError && uniqueAlerts.length === 0 ? (
          <StateView
            kind="error"
            title="Could not load alerts"
            message={alertsError}
            actionLabel="Try again"
            onAction={() => void refreshAlerts()}
          />
        ) : visibleAlerts.length === 0 ? (
          <StateView
            kind="empty"
            title={filter === 'ALL' ? 'No alerts right now' : `No ${filter === 'EVACUATION' ? 'evacuation orders' : 'advisories'}`}
            message={
              filter === 'ALL'
                ? 'Advisories and evacuation orders for your registered zones will appear here.'
                : 'Switch to “All” to see every alert for your area.'
            }
          />
        ) : (
          visibleAlerts.map((alert) => <AlertCard key={alert.id} alert={alert} />)
        )}

        <View style={styles.liveRow}>
          <View
            style={[
              styles.liveDot,
              { backgroundColor: liveConnected ? AbhedyaColors.safeGreen : AbhedyaColors.textDisabled },
            ]}
          />
          <Text style={styles.liveText}>
            {liveConnected
              ? 'Live alerts connected'
              : isOnline
                ? 'Connecting to live alerts…'
                : 'Offline — pull down to retry'}
          </Text>
        </View>

        <Text style={styles.disclaimer}>
          Alerts are issued by the Abhedya control room for your registered household zones. In
          immediate danger, call 112.
        </Text>
      </ScreenContainer>
    </View>
  );
}

function AlertCard({ alert }: { alert: CitizenAlert }) {
  const badge = alertBadge(alert);
  const evacuation = alert.kind === 'EVACUATION';
  const tier = riskTierStyle(alert.tier);

  return (
    <View
      style={[cardStyles.card, evacuation && cardStyles.evacuationCard]}
      accessibilityRole="summary"
      accessibilityLabel={`${badge.label}: ${alert.title}`}
    >
      <View style={cardStyles.topRow}>
        <View style={[cardStyles.iconBox, evacuation && cardStyles.evacuationIconBox]}>
          <SymbolView
            name={alertIcon(alert)}
            tintColor={evacuation ? AbhedyaColors.emergencyRed : AbhedyaColors.primaryNavy}
            size={20}
          />
        </View>
        <View style={cardStyles.meta}>
          <Text style={cardStyles.title}>{alert.title}</Text>
          <Text style={cardStyles.subline}>
            {alert.zoneName ?? 'Your registered area'}
            {alert.hazardType ? ` · ${hazardLabel(alert.hazardType)}` : ''} · Issued{' '}
            {timeAgo(alert.sentAt ?? alert.createdAt)}
          </Text>
        </View>
        <StatusBadge variant={badge.variant} label={badge.label} />
      </View>

      <Text style={cardStyles.message}>{alert.message}</Text>

      {alert.reason ? (
        <Text style={cardStyles.reason}>
          <Text style={cardStyles.reasonLabel}>Why: </Text>
          {alert.reason}
        </Text>
      ) : null}

      <View style={cardStyles.guidance}>
        <SymbolView
          name={icon('info.circle.fill', 'info', 'info')}
          tintColor={AbhedyaColors.infoBlue}
          size={15}
        />
        <Text style={cardStyles.guidanceText}>{guidanceFor(alert)}</Text>
      </View>

      <View style={cardStyles.footer}>
        <View style={[cardStyles.tierPill, { backgroundColor: tier.bg }]}>
          <Text style={[cardStyles.tierText, { color: tier.fg }]}>{tier.label}</Text>
        </View>
        {evacuation ? (
          <Text style={cardStyles.urgentTag}>Leave the area if it is safe to do so</Text>
        ) : null}
      </View>
    </View>
  );
}

const cardStyles = StyleSheet.create({
  card: {
    backgroundColor: AbhedyaColors.surface,
    borderRadius: Radii.lg,
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
    padding: Spacing.base,
    marginBottom: Spacing.md,
    gap: Spacing.sm,
    ...Shadows.sm,
  },
  evacuationCard: {
    borderColor: '#FECACA',
    borderLeftWidth: 4,
    borderLeftColor: AbhedyaColors.emergencyRed,
    backgroundColor: '#FFF9F9',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
  },
  iconBox: {
    width: 38,
    height: 38,
    borderRadius: Radii.md,
    backgroundColor: AbhedyaColors.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  evacuationIconBox: { backgroundColor: AbhedyaColors.emergencyRedLight },
  meta: { flex: 1, gap: 2 },
  title: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textPrimary,
    lineHeight: FontSize.base * 1.35,
  },
  subline: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
    lineHeight: FontSize.xs * 1.45,
  },
  message: {
    fontSize: FontSize.sm,
    color: AbhedyaColors.textPrimary,
    lineHeight: FontSize.sm * 1.55,
  },
  reason: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
    lineHeight: FontSize.xs * 1.55,
    backgroundColor: AbhedyaColors.surfaceElevated,
    borderRadius: Radii.md,
    padding: Spacing.sm,
  },
  reasonLabel: { fontWeight: FontWeight.bold, color: AbhedyaColors.textPrimary },
  guidance: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.xs,
    backgroundColor: AbhedyaColors.infoBlueLight,
    borderRadius: Radii.md,
    padding: Spacing.sm,
  },
  guidanceText: {
    flex: 1,
    fontSize: FontSize.xs,
    color: AbhedyaColors.infoBlue,
    lineHeight: FontSize.xs * 1.5,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    flexWrap: 'wrap',
  },
  tierPill: {
    borderRadius: Radii.full,
    paddingVertical: 2,
    paddingHorizontal: Spacing.sm,
  },
  tierText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.semibold,
  },
  urgentTag: {
    flex: 1,
    fontSize: FontSize.xs,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.emergencyRed,
  },
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: AbhedyaColors.primaryNavy,
  },
  banner: {
    marginBottom: Spacing.md,
  },
  filterRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
    marginBottom: Spacing.base,
  },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.md,
    borderRadius: Radii.full,
    borderWidth: 1.5,
    borderColor: AbhedyaColors.border,
    backgroundColor: AbhedyaColors.surface,
    minHeight: MinTouchTarget - 8,
  },
  filterChipSelected: {
    backgroundColor: AbhedyaColors.primaryNavy,
    borderColor: AbhedyaColors.primaryNavy,
  },
  filterText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.textPrimary,
  },
  filterTextSelected: { color: AbhedyaColors.textOnDark },
  filterCount: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 5,
    backgroundColor: AbhedyaColors.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterCountSelected: { backgroundColor: 'rgba(255,255,255,0.18)' },
  filterCountText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textSecondary,
  },
  filterCountTextSelected: { color: AbhedyaColors.textOnDark },
  pressed: { opacity: 0.85 },
  liveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xs,
    paddingTop: Spacing.md,
  },
  liveDot: { width: 7, height: 7, borderRadius: 4 },
  liveText: { fontSize: FontSize.xs, color: AbhedyaColors.textSecondary },
  disclaimer: {
    marginTop: Spacing.sm,
    fontSize: FontSize.xs,
    color: AbhedyaColors.textDisabled,
    lineHeight: FontSize.xs * 1.6,
    textAlign: 'center',
  },
});
