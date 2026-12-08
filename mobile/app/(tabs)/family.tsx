/**
 * Family tab — household safety, authorised relatives and family links.
 *
 * Two separate relationships, both enforced by the backend:
 *   - GET /api/family/linked → people who authorised MY phone to see them
 *     (only after that relative's number was verified by OTP).
 *   - GET /api/family/links  → relatives who can see a member of MY household.
 *
 * The backend never returns coordinates for either view, so neither does this
 * screen. Live changes arrive through the authenticated `family_status` socket event.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SymbolView } from 'expo-symbols';

import { AbhedyaColors } from '@/constants/Colors';
import { FontSize, FontWeight, MinTouchTarget, Radii, Shadows, Spacing } from '@/constants/Theme';
import { icon, type SymbolName } from '@/constants/Icons';
import {
  isSafeState,
  personStateBadge,
  vulnerabilityLabel,
} from '@/constants/Status';
import { AppHeader } from '@/components/ui/AppHeader';
import { Banner } from '@/components/ui/Banner';
import { InputField } from '@/components/ui/InputField';
import { ScreenContainer } from '@/components/ui/ScreenContainer';
import { SecondaryButton } from '@/components/ui/SecondaryButton';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { StateView } from '@/components/ui/StateView';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useCitizen } from '@/hooks/useCitizen';
import { citizenApi } from '@/services/citizenApi';
import { errorMessage } from '@/services/api';
import { realtime } from '@/services/socket';
import { formatPhone, timeAgo } from '@/utils/format';
import type { FamilyLink, LinkedPerson } from '@/types/citizen';

function needsHelp(state: string): boolean {
  return state === 'AT_RISK' || state === 'SOS' || state === 'LOCATED' || state === 'RESCUE_ASSIGNED';
}

export default function FamilyScreen() {
  const { status, myPersonId, refreshStatus } = useCitizen();

  const [linked, setLinked] = useState<LinkedPerson[]>([]);
  const [links, setLinks] = useState<FamilyLink[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ variant: 'success' | 'warning' | 'danger'; message: string } | null>(
    null
  );

  // Add-relative form
  const [formOpen, setFormOpen] = useState(false);
  const [selectedPersonId, setSelectedPersonId] = useState<string>('');
  const [relativePhone, setRelativePhone] = useState('');
  const [relation, setRelation] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Inline remove confirmation (Alert.alert is a no-op on web)
  const [pendingRemove, setPendingRemove] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  const household = useMemo(() => status?.household ?? [], [status?.household]);

  const load = useCallback(async (mode: 'initial' | 'refresh' = 'initial') => {
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);
    const [linkedResult, linksResult] = await Promise.allSettled([
      citizenApi.getLinkedFamily(),
      citizenApi.getFamilyLinks(),
    ]);

    if (linkedResult.status === 'fulfilled') setLinked(linkedResult.value);
    if (linksResult.status === 'fulfilled') setLinks(linksResult.value);

    const failures: string[] = [];
    if (linkedResult.status === 'rejected') failures.push(errorMessage(linkedResult.reason));
    if (linksResult.status === 'rejected') failures.push(errorMessage(linksResult.reason));
    setError(failures.length === 0 ? null : [...new Set(failures)].join(' '));

    setLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    void load('initial');
  }, [load]);

  // Live status changes for relatives who shared with this phone.
  useEffect(() => {
    const off = realtime.on('family_status', (person) => {
      setLinked((prev) =>
        prev.map((p) => (p.personId === person.personId ? { ...p, ...person } : p))
      );
    });
    return off;
  }, []);

  // Default the link target to the signed-in person once the registry loads.
  useEffect(() => {
    if (!selectedPersonId && myPersonId) setSelectedPersonId(myPersonId);
  }, [myPersonId, selectedPersonId]);

  const safeCount = household.filter((m) => isSafeState(m.state)).length;
  const helpCount = household.filter((m) => needsHelp(m.state)).length;
  const unknownCount = household.filter((m) => m.state === 'UNKNOWN').length;

  const refreshAll = () => {
    void load('refresh');
    void refreshStatus();
  };

  const openForm = () => {
    setFormError(null);
    setNotice(null);
    setFormOpen(true);
  };

  const closeForm = () => {
    if (saving) return;
    setFormOpen(false);
    setFormError(null);
    setRelativePhone('');
    setRelation('');
  };

  async function submitLink() {
    const digits = relativePhone.replace(/\D/g, '');
    if (!selectedPersonId) {
      setFormError('Choose which household member this relative should be able to see.');
      return;
    }
    if (digits.length < 10) {
      setFormError('Enter the relative’s full phone number, including the country code if outside India.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const result = await citizenApi.addFamilyLink({
        personId: selectedPersonId,
        relativePhone: relativePhone.trim(),
        relation: relation.trim() || undefined,
      });
      setNotice({ variant: 'success', message: result.message });
      setFormOpen(false);
      setRelativePhone('');
      setRelation('');
      await load('refresh');
    } catch (err) {
      setFormError(errorMessage(err, 'Could not create the family link.'));
    } finally {
      setSaving(false);
    }
  }

  async function removeLink(link: FamilyLink) {
    setRemoving(link.id);
    setNotice(null);
    try {
      await citizenApi.removeFamilyLink(link.id);
      setLinks((prev) => prev.filter((l) => l.id !== link.id));
      setPendingRemove(null);
      setNotice({
        variant: 'success',
        message: `Removed access for ${formatPhone(link.relativePhone)}.`,
      });
    } catch (err) {
      setNotice({ variant: 'danger', message: errorMessage(err, 'Could not remove the family link.') });
    } finally {
      setRemoving(null);
    }
  }

  return (
    <View style={styles.root}>
      <AppHeader
        title="Family"
        subtitle={
          linked.length > 0
            ? `${linked.length} relative${linked.length === 1 ? '' : 's'} sharing status with you`
            : 'Household safety and trusted relatives'
        }
        withSafeArea
      />

      <ScreenContainer
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={refreshAll}
            tintColor={AbhedyaColors.primaryNavy}
          />
        }
      >
        {notice ? (
          <Banner
            variant={notice.variant}
            message={notice.message}
            onDismiss={() => setNotice(null)}
            style={styles.banner}
          />
        ) : null}

        {error ? (
          <Banner
            variant="warning"
            title="Some family information could not be loaded"
            message={error}
            actionLabel="Try again"
            onAction={() => void load('refresh')}
            style={styles.banner}
          />
        ) : null}

        {/* Household status summary */}
        {household.length > 0 ? (
          <View style={styles.summaryStrip}>
            <SummaryPill
              count={safeCount}
              label="Safe"
              color={AbhedyaColors.safeGreen}
              bg={AbhedyaColors.safeGreenLight}
            />
            <SummaryPill
              count={helpCount}
              label="Needs help"
              color={AbhedyaColors.emergencyRed}
              bg={AbhedyaColors.emergencyRedLight}
            />
            <SummaryPill
              count={unknownCount}
              label="Not heard"
              color={AbhedyaColors.warningAmber}
              bg={AbhedyaColors.warningAmberLight}
            />
          </View>
        ) : null}

        <SectionHeader title="Your household" />
        {loading ? (
          <StateView kind="loading" title="Loading household status…" />
        ) : household.length === 0 ? (
          <StateView
            kind="empty"
            title="No household members found"
            message="Your household registration did not return any members. Pull down to refresh, or contact the control room if this persists."
          />
        ) : (
          household.map((member) => {
            const badge = personStateBadge(member.state);
            return (
              <View key={member.id} style={cardStyles.card}>
                <View style={cardStyles.avatar}>
                  <Text style={cardStyles.avatarLetter}>
                    {member.fullName.charAt(0).toUpperCase()}
                  </Text>
                </View>
                <View style={cardStyles.info}>
                  <View style={cardStyles.nameRow}>
                    <Text style={cardStyles.name}>
                      {member.fullName}
                      {member.isMe ? ' (you)' : ''}
                    </Text>
                    <StatusBadge variant={badge.variant} label={badge.label} />
                  </View>
                  <Text style={cardStyles.relation}>
                    {member.relationship ?? 'Household member'}
                    {member.age != null ? ` · ${member.age} years` : ''}
                  </Text>
                  <Text style={cardStyles.statusText}>{member.statusText}</Text>
                  {member.vulnerabilities.length > 0 ? (
                    <Text style={cardStyles.vulnerability}>
                      Support needs: {member.vulnerabilities.map(vulnerabilityLabel).join(', ')}
                    </Text>
                  ) : null}
                </View>
              </View>
            );
          })
        )}

        {/* Relatives who shared their status with me */}
        <SectionHeader title="Relatives sharing with you" style={styles.sectionHeader} />
        <Text style={styles.sectionExplainer}>
          They can only appear here after verifying their phone number with an OTP. Exact
          locations are never shown.
        </Text>
        {loading ? (
          <StateView kind="loading" title="Loading family statuses…" />
        ) : linked.length === 0 ? (
          <StateView
            kind="empty"
            title="No relatives have shared their status yet"
            message="Ask your relative to add your phone number from their own Family screen. Once they log in with OTP, their status will appear here."
          />
        ) : (
          linked.map((person) => (
            <LinkedPersonCard key={person.personId} person={person} />
          ))
        )}

        {/* Who can see our household */}
        <SectionHeader
          title="Relatives who can see your household"
          action={formOpen ? undefined : 'Add relative'}
          onActionPress={formOpen ? undefined : openForm}
          style={styles.sectionHeader}
        />
        <Text style={styles.sectionExplainer}>
          A relative becomes active only after they log in with the phone number you add. Until
          then they cannot see any status.
        </Text>

        {formOpen ? (
          <View style={styles.formCard}>
            <Text style={styles.formTitle}>Share status with a trusted relative</Text>

            {household.length > 1 ? (
              <>
                <Text style={styles.fieldLabel}>Whose status can they see?</Text>
                <View style={styles.memberRow}>
                  {household.map((member) => {
                    const selected = selectedPersonId === member.id;
                    return (
                      <Pressable
                        key={member.id}
                        onPress={() => setSelectedPersonId(member.id)}
                        style={({ pressed }) => [
                          styles.memberChip,
                          selected && styles.memberChipSelected,
                          pressed && styles.pressed,
                        ]}
                        accessibilityRole="radio"
                        accessibilityState={{ selected }}
                        accessibilityLabel={member.fullName}
                      >
                        <Text
                          style={[styles.memberChipText, selected && styles.memberChipTextSelected]}
                        >
                          {member.fullName.split(' ')[0]}
                          {member.isMe ? ' (you)' : ''}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </>
            ) : null}

            <InputField
              label="Relative’s phone number"
              value={relativePhone}
              onChangeText={setRelativePhone}
              placeholder="+91 98765 43210"
              keyboardType="phone-pad"
              autoComplete="tel"
              textContentType="telephoneNumber"
              helperText="Use the number they will verify by OTP when they sign in."
              required
            />
            <InputField
              label="Relationship (optional)"
              value={relation}
              onChangeText={setRelation}
              placeholder="Mother, brother, neighbour…"
              maxLength={50}
            />

            {formError ? (
              <Banner
                variant="danger"
                message={formError}
                onDismiss={() => setFormError(null)}
                style={styles.formBanner}
              />
            ) : null}

            <SecondaryButton
              label={saving ? 'Saving…' : 'Create family link'}
              onPress={() => void submitLink()}
              disabled={saving}
            />
            <Pressable
              onPress={closeForm}
              disabled={saving}
              style={({ pressed }) => [styles.formCancel, pressed && styles.pressed]}
              accessibilityRole="button"
            >
              <Text style={styles.formCancelText}>Cancel</Text>
            </Pressable>
          </View>
        ) : null}

        {links.length === 0 && !formOpen && !loading ? (
          <StateView
            kind="empty"
            title="No relatives can see your status yet"
            message="Add a trusted relative’s phone number so they can check on your household after a disaster."
            actionLabel="Add relative"
            onAction={openForm}
          />
        ) : (
          links.map((link) => {
            const confirming = pendingRemove === link.id;
            return (
              <View key={link.id} style={cardStyles.card}>
                <View style={cardStyles.iconAvatar}>
                  <SymbolView
                    name={icon('person.crop.circle.badge.checkmark', 'verified_user', 'verified_user')}
                    tintColor={AbhedyaColors.primaryNavy}
                    size={22}
                  />
                </View>
                <View style={cardStyles.info}>
                  <View style={cardStyles.nameRow}>
                    <Text style={cardStyles.name}>{formatPhone(link.relativePhone)}</Text>
                    <StatusBadge
                      variant={link.verifiedAt ? 'safe' : 'warning'}
                      label={link.verifiedAt ? 'Active' : 'Awaiting OTP'}
                    />
                  </View>
                  <Text style={cardStyles.relation}>
                    Can see {link.personName}
                    {link.relation ? ` · ${link.relation}` : ''}
                  </Text>
                  <Text style={cardStyles.statusText}>
                    {link.verifiedAt
                      ? `Number verified ${timeAgo(link.verifiedAt)}. They can check this status.`
                      : 'Link saved. It becomes active after this number signs in with OTP.'}
                  </Text>

                  {confirming ? (
                    <View style={styles.confirmRemoveBox}>
                      <Text style={styles.confirmRemoveText}>
                        Remove this relative’s access?
                      </Text>
                      <View style={styles.confirmRemoveRow}>
                        <Pressable
                          onPress={() => void removeLink(link)}
                          disabled={removing === link.id}
                          style={({ pressed }) => [
                            styles.removeConfirmBtn,
                            pressed && styles.pressed,
                          ]}
                          accessibilityRole="button"
                        >
                          <Text style={styles.removeConfirmText}>
                            {removing === link.id ? 'Removing…' : 'Remove access'}
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() => setPendingRemove(null)}
                          disabled={removing === link.id}
                          style={({ pressed }) => [styles.cancelRemoveBtn, pressed && styles.pressed]}
                          accessibilityRole="button"
                        >
                          <Text style={styles.cancelRemoveText}>Cancel</Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : (
                    <Pressable
                      onPress={() => setPendingRemove(link.id)}
                      style={({ pressed }) => [styles.removeLinkBtn, pressed && styles.pressed]}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove access for ${formatPhone(link.relativePhone)}`}
                    >
                      <Text style={styles.removeLinkText}>Remove access</Text>
                    </Pressable>
                  )}
                </View>
              </View>
            );
          })
        )}

        <View style={styles.privacyNote}>
          <SymbolView
            name={icon('lock.shield.fill', 'security', 'security')}
            tintColor={AbhedyaColors.textSecondary}
            size={16}
          />
          <Text style={styles.privacyText}>
            Family status is limited to plain-language safety information and shelter names.
            Coordinates, phone numbers and medical details are never shared here. Every relative
            status lookup is logged by the backend.
          </Text>
        </View>
      </ScreenContainer>
    </View>
  );
}

function SummaryPill({
  count,
  label,
  color,
  bg,
}: {
  count: number;
  label: string;
  color: string;
  bg: string;
}) {
  return (
    <View style={[pillStyles.pill, { backgroundColor: bg }]}>
      <Text style={[pillStyles.count, { color }]}>{count}</Text>
      <Text style={[pillStyles.label, { color }]}>{label}</Text>
    </View>
  );
}

const pillStyles = StyleSheet.create({
  pill: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: Spacing.sm,
    borderRadius: Radii.md,
  },
  count: {
    fontSize: FontSize.xl,
    fontWeight: FontWeight.extrabold,
  },
  label: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.medium,
    marginTop: 2,
  },
});

function LinkedPersonCard({ person }: { person: LinkedPerson }) {
  const badge = personStateBadge(person.state);
  return (
    <View style={cardStyles.card}>
      <View style={cardStyles.avatar}>
        <Text style={cardStyles.avatarLetter}>{person.fullName.charAt(0).toUpperCase()}</Text>
      </View>
      <View style={cardStyles.info}>
        <View style={cardStyles.nameRow}>
          <Text style={cardStyles.name}>{person.fullName}</Text>
          <StatusBadge variant={badge.variant} label={badge.label} />
        </View>
        <Text style={cardStyles.relation}>{person.relation ?? 'Relative'}</Text>
        <Text style={cardStyles.statusText}>{person.statusText}</Text>
        <Text style={cardStyles.meta}>
          {person.shelterName ? `${person.shelterName} · ` : ''}
          Updated {timeAgo(person.updatedAt)}
        </Text>
        {person.inActiveIncident ? (
          <View style={styles.incidentTag}>
            <SymbolView
              name={icon('exclamationmark.triangle.fill', 'warning', 'warning')}
              tintColor={AbhedyaColors.warningAmber}
              size={12}
            />
            <Text style={styles.incidentTagText}>In an area with an active incident</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const cardStyles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: AbhedyaColors.surface,
    borderRadius: Radii.lg,
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
    padding: Spacing.base,
    marginBottom: Spacing.sm,
    gap: Spacing.md,
    ...Shadows.sm,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: AbhedyaColors.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
  },
  avatarLetter: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.primaryNavy,
  },
  iconAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: AbhedyaColors.infoBlueLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  info: { flex: 1, gap: 2 },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: Spacing.xs,
    gap: Spacing.xs,
    flexWrap: 'wrap',
  },
  name: {
    flexShrink: 1,
    fontSize: FontSize.base,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.textPrimary,
  },
  relation: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
    fontWeight: FontWeight.medium,
  },
  statusText: {
    fontSize: FontSize.sm,
    color: AbhedyaColors.textPrimary,
    lineHeight: FontSize.sm * 1.45,
  },
  vulnerability: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
    lineHeight: FontSize.xs * 1.45,
  },
  meta: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textDisabled,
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
  summaryStrip: {
    flexDirection: 'row',
    gap: Spacing.sm,
    marginBottom: Spacing.xl,
  },
  sectionHeader: {
    marginTop: Spacing.lg,
  },
  sectionExplainer: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
    lineHeight: FontSize.xs * 1.55,
    marginBottom: Spacing.md,
  },
  pressed: { opacity: 0.85 },

  formCard: {
    backgroundColor: AbhedyaColors.surface,
    borderRadius: Radii.lg,
    borderWidth: 1,
    borderColor: AbhedyaColors.primaryNavy,
    padding: Spacing.base,
    marginBottom: Spacing.md,
    ...Shadows.sm,
  },
  formTitle: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textPrimary,
    marginBottom: Spacing.md,
  },
  formBanner: {
    marginBottom: Spacing.md,
  },
  fieldLabel: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.textPrimary,
    marginBottom: Spacing.sm,
  },
  memberRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
    marginBottom: Spacing.base,
  },
  memberChip: {
    borderRadius: Radii.full,
    borderWidth: 1.5,
    borderColor: AbhedyaColors.border,
    paddingVertical: Spacing.xs,
    paddingHorizontal: Spacing.md,
    minHeight: MinTouchTarget - 8,
    justifyContent: 'center',
  },
  memberChipSelected: {
    backgroundColor: AbhedyaColors.primaryNavy,
    borderColor: AbhedyaColors.primaryNavy,
  },
  memberChipText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.textPrimary,
  },
  memberChipTextSelected: { color: AbhedyaColors.textOnDark },
  formCancel: {
    alignItems: 'center',
    paddingVertical: Spacing.md,
    marginTop: Spacing.xs,
  },
  formCancelText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.textSecondary,
  },

  removeLinkBtn: {
    alignSelf: 'flex-start',
    paddingVertical: Spacing.xs,
    marginTop: Spacing.xs,
    minHeight: 32,
    justifyContent: 'center',
  },
  removeLinkText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.emergencyRed,
    textDecorationLine: 'underline',
  },
  confirmRemoveBox: {
    backgroundColor: AbhedyaColors.emergencyRedLight,
    borderRadius: Radii.md,
    padding: Spacing.sm,
    marginTop: Spacing.sm,
    gap: Spacing.xs,
  },
  confirmRemoveText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.emergencyRed,
  },
  confirmRemoveRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
    alignItems: 'center',
  },
  removeConfirmBtn: {
    backgroundColor: AbhedyaColors.emergencyRed,
    borderRadius: Radii.sm,
    paddingVertical: Spacing.xs,
    paddingHorizontal: Spacing.md,
    minHeight: 36,
    justifyContent: 'center',
  },
  removeConfirmText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textOnRed,
  },
  cancelRemoveBtn: {
    paddingVertical: Spacing.xs,
    paddingHorizontal: Spacing.sm,
    minHeight: 36,
    justifyContent: 'center',
  },
  cancelRemoveText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.textSecondary,
  },

  incidentTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    marginTop: Spacing.xs,
  },
  incidentTagText: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.warningAmber,
    fontWeight: FontWeight.medium,
  },

  privacyNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
    backgroundColor: AbhedyaColors.surfaceElevated,
    borderRadius: Radii.md,
    padding: Spacing.base,
    marginTop: Spacing.lg,
  },
  privacyText: {
    flex: 1,
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
    lineHeight: FontSize.xs * 1.55,
  },
});
