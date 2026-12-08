/**
 * Home screen — live citizen dashboard.
 *
 * Everything here comes from GET /api/me/status and the shared CitizenProvider
 * (which also receives `my_status`, `alert` and `family_status` socket events).
 * The app never writes registry state directly: "I'm Safe" calls the backend
 * state-machine endpoint and re-renders from the refreshed status.
 */

import React, { useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AbhedyaColors } from '@/constants/Colors';
import { FontSize, FontWeight, MinTouchTarget, Radii, Shadows, Spacing } from '@/constants/Theme';
import { icon, type SymbolName } from '@/constants/Icons';
import { hazardLabel, canMarkSafe, isSafeState, needLabel, personStateBadge, riskTierStyle, sosProgressText } from '@/constants/Status';
import { AppHeader } from '@/components/ui/AppHeader';
import { Banner } from '@/components/ui/Banner';
import { EmergencyButton } from '@/components/ui/EmergencyButton';
import { InfoCard } from '@/components/ui/InfoCard';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { StateView } from '@/components/ui/StateView';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useAuth } from '@/hooks/useAuth';
import { useCitizen } from '@/hooks/useCitizen';
import { formatDistance, greeting, timeAgo } from '@/utils/format';
import type { PersonState } from '@/types/citizen';

function stateExplanation(state: PersonState | null | undefined): string {
  switch (state) {
    case 'CHECKED_IN_SAFE':
      return 'Self-reported safe. A rescue team has not verified this yet.';
    case 'CONFIRMED_SAFE':
      return 'Verified safe by a rescue team or shelter officer.';
    case 'IN_SHELTER':
      return 'Checked in at a shelter by shelter staff.';
    case 'RESCUED':
      return 'Rescued. Being rescued is not the same as being confirmed safe — stay reachable until a team or shelter records you.';
    case 'SOS':
      return 'Your SOS reached the control room. Keep your phone on and stay where you are if it is safe.';
    case 'LOCATED':
      return 'Your position has been established. A rescue team will be assigned.';
    case 'RESCUE_ASSIGNED':
      return 'A rescue team has been assigned to you.';
    case 'AT_RISK':
      return 'You are in an active hazard area and have not checked in yet.';
    case 'UNKNOWN':
      return 'The control room has not heard from you. Check in or send an SOS.';
    case 'REGISTERED':
      return 'No active emergency is recorded for your household.';
    default:
      return 'Registry status is not available yet.';
  }
}

export default function HomeScreen() {
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const {
    myPersonId,
    status,
    statusLoading,
    statusRefreshing,
    statusError,
    refreshStatus,
    refreshAlerts,
    alerts,
    unseenAlertCount,
    markSafe,
    isOnline,
    liveConnected,
    queue,
    queueNotice,
    clearQueueNotice,
    retryQueue,
  } = useCitizen();

  const [safeBusy, setSafeBusy] = useState(false);
  const [safeNotice, setSafeNotice] = useState<{ variant: 'success' | 'warning' | 'danger'; message: string } | null>(
    null
  );

  const person = status?.person ?? null;
  const badge = personStateBadge(person?.state);
  const displayName =
    person?.fullName?.split(' ')[0] || user?.profile?.fullName?.split(' ')[0] || 'Citizen';
  const activeAlert =
    alerts.find((a) => a.kind === 'EVACUATION') ?? alerts[0] ?? null;
  const nearestShelter = status?.shelters?.[0] ?? null;

  const safeState = (() => {
    if (!person) return { disabled: true, sublabel: 'Status not loaded' };
    if (person.state === 'CONFIRMED_SAFE') return { disabled: true, sublabel: 'Verified by a human' };
    if (person.state === 'CHECKED_IN_SAFE') return { disabled: true, sublabel: 'Self-reported' };
    if (person.state === 'IN_SHELTER') return { disabled: true, sublabel: 'Checked in at a shelter' };
    if (person.state === 'RESCUE_ASSIGNED') return { disabled: true, sublabel: 'A team is on the way' };
    if (person.state === 'RESCUED') return { disabled: true, sublabel: 'Awaiting shelter confirmation' };
    if (person.state === 'REGISTERED') return { disabled: true, sublabel: 'No active emergency' };
    if (!canMarkSafe(person.state)) return { disabled: true, sublabel: 'Check-in not available' };
    return { disabled: false, sublabel: 'Check in your status' };
  })();

  const handleSafe = async () => {
    if (!myPersonId || safeBusy || safeState.disabled) return;
    setSafeBusy(true);
    setSafeNotice(null);
    try {
      const outcome = await markSafe(myPersonId);
      setSafeNotice({
        variant: outcome.kind === 'sent' ? 'success' : outcome.kind === 'queued' ? 'warning' : 'danger',
        message: outcome.message,
      });
    } finally {
      setSafeBusy(false);
    }
  };

  return (
    <View style={styles.root}>
      <AppHeader
        title="Abhedya"
        subtitle={`${greeting()}, ${displayName}`}
        withSafeArea
        rightSlot={
          <Pressable
            onPress={() => router.push('/(tabs)/alerts')}
            accessibilityLabel="View alerts"
            accessibilityRole="button"
            style={styles.notifBtn}
          >
            <SymbolView
              name={icon('bell.badge', 'notifications', 'notifications')}
              tintColor={AbhedyaColors.warningAmber}
              size={24}
            />
            {unseenAlertCount > 0 ? (
              <View style={styles.notifCount}>
                <Text style={styles.notifCountText}>{unseenAlertCount > 9 ? '9+' : unseenAlertCount}</Text>
              </View>
            ) : null}
          </Pressable>
        }
      />

      <ScrollView
        contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + Spacing.xxxl }]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={statusRefreshing}
            onRefresh={() => {
              void refreshStatus();
              void refreshAlerts();
            }}
            tintColor={AbhedyaColors.primaryNavy}
          />
        }
      >
        {!isOnline ? (
          <Banner
            variant="warning"
            title="You are offline"
            message="Cached information is shown. SOS and safe check-ins are saved on this phone and sent automatically when connectivity returns."
            style={styles.banner}
          />
        ) : null}

        {queue.length > 0 ? (
          <Banner
            variant="warning"
            title={`${queue.length} action${queue.length === 1 ? '' : 's'} waiting to send`}
            message={
              queueNotice?.message ??
              'Life-safety actions are stored safely on this device and retried automatically.'
            }
            actionLabel="Retry now"
            onAction={() => void retryQueue()}
            style={styles.banner}
          />
        ) : queueNotice ? (
          <Banner
            variant={queueNotice.ok ? 'success' : 'danger'}
            message={queueNotice.message}
            onDismiss={clearQueueNotice}
            style={styles.banner}
          />
        ) : null}

        {safeNotice ? (
          <Banner
            variant={safeNotice.variant}
            message={safeNotice.message}
            onDismiss={() => setSafeNotice(null)}
            style={styles.banner}
          />
        ) : null}

        {statusError && status ? (
          <Banner
            variant="warning"
            title="Showing the last saved update"
            message={statusError}
            actionLabel="Try again"
            onAction={() => void refreshStatus()}
            style={styles.banner}
          />
        ) : null}

        {/* A. Current registry status */}
        <View style={styles.section}>
          <SectionHeader title="Your safety status" />
          {statusLoading && !status ? (
            <StateView kind="loading" title="Loading your registry status…" />
          ) : !status && statusError ? (
            <StateView
              kind="error"
              title="Could not load your status"
              message={statusError}
              actionLabel="Try again"
              onAction={() => void refreshStatus()}
            />
          ) : !person ? (
            <StateView
              kind="empty"
              title="Registry profile not linked"
              message="Your account is signed in but no person record is linked yet. Pull to refresh, or complete household registration from Profile."
              actionLabel="Refresh"
              onAction={() => void refreshStatus()}
            />
          ) : (
            <InfoCard
              title={person.fullName}
              body={person.statusText}
              badge={<StatusBadge variant={badge.variant} label={badge.label} />}
              footer={
                <View style={styles.metaList}>
                  <MetaRow
                    iconName={icon('clock.fill', 'schedule', 'schedule')}
                    label={`Last contact ${timeAgo(person.lastContactAt ?? person.updatedAt ?? null)}`}
                    sublabel={stateExplanation(person.state)}
                  />
                  {person.shelterName ? (
                    <MetaRow
                      iconName={icon('building.2.fill', 'apartment', 'apartment')}
                      label={person.shelterName}
                      sublabel="Current shelter"
                    />
                  ) : null}
                  {person.state === 'CHECKED_IN_SAFE' ? (
                    <Text style={styles.selfReportedNote}>
                      Self-reported safety is not the same as human-confirmed safety. A shelter desk or rescue team
                      can verify you.
                    </Text>
                  ) : null}
                </View>
              }
            />
          )}
        </View>

        {/* B. Emergency actions */}
        <View style={styles.section}>
          <SectionHeader title="Emergency actions" />
          <EmergencyButton
            label="SOS"
            subtitle="Send an emergency request to the control room"
            onPress={() => router.push('/sos')}
            style={styles.sosButton}
          />

          <View style={styles.actionRow}>
            <ActionTile
              label={
                person && isSafeState(person.state)
                  ? 'Recorded safe'
                  : safeBusy
                    ? 'Sending…'
                    : "I'm Safe"
              }
              sublabel={safeState.sublabel}
              color={AbhedyaColors.safeGreen}
              bgColor={AbhedyaColors.safeGreenLight}
              onPress={handleSafe}
              disabled={safeBusy || !myPersonId || safeState.disabled}
            />
            <ActionTile
              label="Family Status"
              sublabel="Authorised relatives only"
              color={AbhedyaColors.primaryNavy}
              bgColor={AbhedyaColors.surface}
              onPress={() => router.push('/(tabs)/family')}
            />
          </View>
        </View>

        {/* C. Open SOS updates */}
        {status?.openSos?.length ? (
          <View style={styles.section}>
            <SectionHeader title="Your SOS" />
            {status.openSos.map((sos) => (
              <InfoCard
                key={sos.id}
                title={`${needLabel(sos.needCode)} · urgency ${sos.urgency ?? '—'}/5`}
                body={sosProgressText(sos)}
                badge={
                  <StatusBadge
                    variant={sos.status === 'ASSIGNED' ? 'warning' : 'danger'}
                    label={sos.status === 'ASSIGNED' ? 'Team assigned' : 'Received'}
                  />
                }
                footer={
                  <Text style={styles.sosMeta}>
                    Reference {sos.id.slice(0, 8).toUpperCase()} · {timeAgo(sos.createdAt)}
                    {sos.reportCount > 1 ? ` · ${sos.reportCount} reports merged` : ''}
                  </Text>
                }
                style={styles.cardSpacing}
              />
            ))}
          </View>
        ) : null}

        {/* D. Active alert */}
        <View style={styles.section}>
          <SectionHeader
            title="Active alerts"
            action={alerts.length > 0 ? 'See all' : undefined}
            onActionPress={() => router.push('/(tabs)/alerts')}
          />
          {activeAlert ? (
            <InfoCard
              title={activeAlert.title}
              body={activeAlert.message}
              surfaceColor={
                activeAlert.kind === 'EVACUATION' ? AbhedyaColors.emergencyRedLight : undefined
              }
              badge={
                <StatusBadge
                  variant={activeAlert.kind === 'EVACUATION' ? 'danger' : 'warning'}
                  label={activeAlert.kind === 'EVACUATION' ? 'Evacuation' : 'Advisory'}
                />
              }
              footer={
                <View style={styles.metaList}>
                  <MetaRow
                    iconName={icon('map.fill', 'map', 'map')}
                    label={activeAlert.zoneName ?? 'All registered citizens'}
                    sublabel={`Issued ${timeAgo(activeAlert.sentAt ?? activeAlert.createdAt)}`}
                  />
                  <Pressable
                    onPress={() => router.push('/(tabs)/alerts')}
                    accessibilityRole="button"
                    style={styles.linkRow}
                  >
                    <Text style={styles.linkText}>Read all alerts</Text>
                  </Pressable>
                </View>
              }
            />
          ) : (
            <StateView
              kind="empty"
              title="No alerts right now"
              message="You will see advisories and evacuation orders for your registered zones here."
            />
          )}
        </View>

        {/* E. Incident and zones */}
        {status?.incident ? (
          <View style={styles.section}>
            <SectionHeader title="Active disaster" />
            <InfoCard
              title={status.incident.name}
              body={`${hazardLabel(status.incident.hazardType)} · incident ${status.incident.status.toLowerCase()}`}
              badge={<StatusBadge variant="danger" label="Active" />}
              footer={
                <View style={styles.metaList}>
                  {status.zones.length > 0 ? (
                    <View style={styles.zoneRow}>
                      {status.zones.map((zone) => {
                        const style = riskTierStyle(zone.riskTier);
                        return (
                          <View key={zone.id} style={[styles.zonePill, { backgroundColor: style.bg }]}>
                            <Text style={[styles.zoneText, { color: style.fg }]}>
                              {zone.name} · {style.label}
                            </Text>
                          </View>
                        );
                      })}
                    </View>
                  ) : (
                    <Text style={styles.sosMeta}>No hazard zone is linked to your household yet.</Text>
                  )}
                  {status.incident.activatedAt ? (
                    <Text style={styles.sosMeta}>Activated {timeAgo(status.incident.activatedAt)}</Text>
                  ) : null}
                </View>
              }
            />
          </View>
        ) : null}

        {/* F. Nearest shelter preview */}
        {nearestShelter ? (
          <View style={styles.section}>
            <SectionHeader
              title="Nearest shelter"
              action="Find shelters"
              onActionPress={() => router.push('/(tabs)/safety')}
            />
            <InfoCard
              title={nearestShelter.name}
              body={nearestShelter.address ?? 'Address not recorded'}
              badge={
                <StatusBadge
                  variant={nearestShelter.available > 0 ? 'safe' : 'danger'}
                  label={nearestShelter.available > 0 ? `${nearestShelter.available} free` : 'Full'}
                />
              }
              onPress={() => router.push('/(tabs)/safety')}
              footer={
                <View style={styles.metaList}>
                  <MetaRow
                    iconName={icon('location.fill', 'location_on', 'location_on')}
                    label={formatDistance(nearestShelter.distanceM) ?? 'Distance unavailable'}
                    sublabel={nearestShelter.hasMedic ? 'Medic on site' : 'Shelter desk available'}
                  />
                </View>
              }
            />
          </View>
        ) : null}

        {/* G. Quick access */}
        <View style={styles.section}>
          <SectionHeader title="Quick access" />
          <View style={styles.quickRow}>
            <QuickAccessCard
              iconName={icon('building.2.fill', 'apartment', 'apartment')}
              label="Shelters"
              onPress={() => router.push('/(tabs)/safety')}
            />
            <QuickAccessCard
              iconName={icon('bell.fill', 'notifications', 'notifications')}
              label="Alerts"
              onPress={() => router.push('/(tabs)/alerts')}
            />
            <QuickAccessCard
              iconName={icon('person.2.fill', 'group', 'group')}
              label="Family"
              onPress={() => router.push('/(tabs)/family')}
            />
          </View>
        </View>

        <View style={styles.liveRow}>
          <View
            style={[styles.liveDot, { backgroundColor: liveConnected ? AbhedyaColors.safeGreen : AbhedyaColors.textDisabled }]}
          />
          <Text style={styles.liveText}>
            {liveConnected ? 'Live registry updates connected' : isOnline ? 'Reconnecting to live updates…' : 'Offline'}
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

function MetaRow({
  iconName,
  label,
  sublabel,
}: {
  iconName: SymbolName;
  label: string;
  sublabel?: string;
}) {
  return (
    <View style={metaStyles.row}>
      <SymbolView name={iconName} tintColor={AbhedyaColors.textSecondary} size={14} />
      <View style={metaStyles.textGroup}>
        <Text style={metaStyles.label}>{label}</Text>
        {sublabel ? <Text style={metaStyles.sublabel}>{sublabel}</Text> : null}
      </View>
    </View>
  );
}

const metaStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.xs,
    marginBottom: Spacing.xs,
  },
  textGroup: { flex: 1 },
  label: {
    fontSize: FontSize.sm,
    color: AbhedyaColors.textSecondary,
    fontWeight: FontWeight.medium,
  },
  sublabel: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textDisabled,
    marginTop: 1,
    lineHeight: FontSize.xs * 1.5,
  },
});

function ActionTile({
  label,
  sublabel,
  color,
  bgColor,
  onPress,
  disabled,
}: {
  label: string;
  sublabel: string;
  color: string;
  bgColor: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        tileStyles.tile,
        { backgroundColor: bgColor },
        disabled && tileStyles.disabled,
        pressed && tileStyles.pressed,
      ]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled) }}
    >
      <Text style={[tileStyles.label, { color }]}>{label}</Text>
      <Text style={tileStyles.sublabel}>{sublabel}</Text>
    </Pressable>
  );
}

const tileStyles = StyleSheet.create({
  tile: {
    flex: 1,
    borderRadius: Radii.lg,
    padding: Spacing.base,
    minHeight: MinTouchTarget + 24,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
    ...Shadows.sm,
  },
  disabled: { opacity: 0.55 },
  pressed: { opacity: 0.85 },
  label: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.bold,
    marginBottom: Spacing.xs,
  },
  sublabel: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
  },
});

function QuickAccessCard({
  iconName,
  label,
  onPress,
}: {
  iconName: SymbolName;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [quickStyles.card, pressed && quickStyles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <View style={quickStyles.iconBox}>
        <SymbolView name={iconName} tintColor={AbhedyaColors.primaryNavy} size={22} />
      </View>
      <Text style={quickStyles.label}>{label}</Text>
    </Pressable>
  );
}

const quickStyles = StyleSheet.create({
  card: {
    flex: 1,
    backgroundColor: AbhedyaColors.surface,
    borderRadius: Radii.lg,
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
    padding: Spacing.md,
    alignItems: 'center',
    gap: Spacing.xs,
    minHeight: 84,
    ...Shadows.sm,
  },
  pressed: { opacity: 0.85 },
  iconBox: {
    width: 40,
    height: 40,
    borderRadius: Radii.md,
    backgroundColor: AbhedyaColors.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.textPrimary,
    textAlign: 'center',
  },
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: AbhedyaColors.primaryNavy,
  },
  scrollContent: {
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.lg,
    backgroundColor: AbhedyaColors.background,
  },
  banner: {
    marginBottom: Spacing.md,
  },
  section: {
    marginBottom: Spacing.xl,
  },
  sosButton: {
    marginBottom: Spacing.md,
  },
  actionRow: {
    flexDirection: 'row',
    gap: Spacing.md,
  },
  cardSpacing: {
    marginBottom: Spacing.sm,
  },
  metaList: {
    gap: Spacing.xs,
  },
  selfReportedNote: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.warningAmber,
    lineHeight: FontSize.xs * 1.55,
    marginTop: Spacing.xs,
  },
  sosMeta: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
    lineHeight: FontSize.xs * 1.5,
  },
  zoneRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.xs,
    marginBottom: Spacing.xs,
  },
  zonePill: {
    borderRadius: Radii.full,
    paddingVertical: Spacing.xs,
    paddingHorizontal: Spacing.sm,
  },
  zoneText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.semibold,
  },
  linkRow: {
    paddingVertical: Spacing.xs,
    minHeight: 32,
    justifyContent: 'center',
  },
  linkText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.primaryNavy,
    textDecorationLine: 'underline',
  },
  quickRow: {
    flexDirection: 'row',
    gap: Spacing.md,
  },
  notifBtn: {
    padding: Spacing.xs,
    position: 'relative',
  },
  notifCount: {
    position: 'absolute',
    top: 0,
    right: 0,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: AbhedyaColors.emergencyRed,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  notifCountText: {
    color: AbhedyaColors.textOnRed,
    fontSize: 9,
    fontWeight: FontWeight.bold,
  },
  liveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xs,
    paddingTop: Spacing.sm,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  liveText: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
  },
});
