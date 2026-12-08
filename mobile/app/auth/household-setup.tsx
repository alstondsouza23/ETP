/**
 * ResQTech — Household Registration Screen (Step 2 of 2)
 *
 * Connects citizen households into the Central Person Registry schema.
 * Note: Submissions are self-reported and marked unverified until inspected by authorities.
 */

import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  View,
  Text,
  StyleSheet,
  Pressable,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
} from 'react-native';
import { Redirect, router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AbhedyaColors } from '@/constants/Colors';
import { FontSize, FontWeight, Radii, Shadows, Spacing } from '@/constants/Theme';
import { icon } from '@/constants/Icons';
import { InputField } from '@/components/ui/InputField';
import { PrimaryButton } from '@/components/ui/PrimaryButton';
import { SecondaryButton } from '@/components/ui/SecondaryButton';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { Banner } from '@/components/ui/Banner';
import { useAuth } from '@/hooks/useAuth';
import { getCurrentLocation } from '@/services/location';
import { VULNERABILITY_LABELS } from '@/constants/Status';
import { VULNERABILITIES, type LatLng, type Vulnerability } from '@/types/citizen';
import { HouseholdMember } from '@/types/auth';

const INDIAN_STATES = ['Karnataka', 'Kerala', 'Tamil Nadu', 'Maharashtra', 'Assam', 'Odisha'];

function isSelfMember(m: HouseholdMember): boolean {
  return m.relationship.trim().toLowerCase() === 'self';
}

function toggleVulnerability(list: string[] | undefined, value: Vulnerability): Vulnerability[] {
  const current = (list ?? []) as Vulnerability[];
  return current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
}

export default function HouseholdSetupScreen() {
  const insets = useSafeAreaInsets();
  const { user, isRestoringSession, registerHousehold, isLoading } = useAuth();

  const [addressLine1, setAddressLine1] = useState(user?.household?.addressLine1 || '');
  const [city, setCity] = useState(user?.household?.city || 'Bengaluru');
  const [district, setDistrict] = useState(user?.household?.district || 'Bengaluru Urban');
  const [state, setState] = useState(user?.household?.state || 'Karnataka');
  const [pinCode, setPinCode] = useState(user?.household?.pinCode || '');
  const submittingRef = useRef(false);

  // Members list (defaults with the registered user as Self)
  const [members, setMembers] = useState<HouseholdMember[]>(() => {
    const existing =
      user?.household?.members && user.household.members.length > 0
        ? user.household.members.map((m) => ({ ...m }))
        : [];
    if (!existing.some(isSelfMember)) {
      existing.unshift({
        id: 'self_1',
        fullName: user?.profile?.fullName || 'Primary Citizen',
        relationship: 'Self',
        age: user?.profile?.age,
        vulnerabilities: [],
      });
    }
    return existing;
  });

  // Sync primary Self member name/age if user.profile loaded after initial render
  React.useEffect(() => {
    if (!user?.profile?.fullName) return;
    setMembers((prev) =>
      prev.map((m) =>
        isSelfMember(m) && (m.fullName === 'Primary Citizen' || !m.fullName.trim())
          ? { ...m, fullName: user.profile!.fullName, age: m.age ?? user.profile!.age }
          : m
      )
    );
  }, [user?.profile?.fullName, user?.profile?.age]);

  // New Member Modal / Inline Form State
  const [isAddingMember, setIsAddingMember] = useState(false);
  const [newMemberName, setNewMemberName] = useState('');
  const [newMemberRelation, setNewMemberRelation] = useState('');
  const [newMemberAge, setNewMemberAge] = useState('');
  const [newMemberVulnerabilities, setNewMemberVulnerabilities] = useState<Vulnerability[]>([]);
  const [addMemberError, setAddMemberError] = useState<string | null>(null);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [location, setLocation] = useState<LatLng | null>(user?.household?.location ?? null);
  const [locating, setLocating] = useState(false);
  const [locationMessage, setLocationMessage] = useState<string | null>(null);

  const selfMember = members.find(isSelfMember);

  const captureLocation = async (requestPermission: boolean) => {
    setLocating(true);
    setLocationMessage(null);
    try {
      const loc = await getCurrentLocation({ request: requestPermission, timeoutMs: 8000 });
      if (loc) {
        setLocation(loc);
        setLocationMessage('House location captured from this device.');
      } else if (location) {
        setLocationMessage(
          'Could not get a fresh GPS fix, so the previously saved household position will be used.'
        );
      } else if (requestPermission) {
        setLocationMessage(
          'Location permission was not granted or GPS is unavailable. You can still register using the address above; rescuers will use that address until a location is shared.'
        );
      } else {
        setLocationMessage(
          'No saved GPS fix yet. Tap "Detect my location" to attach this household to a map position.'
        );
      }
      return loc;
    } finally {
      setLocating(false);
    }
  };

  React.useEffect(() => {
    if (isRestoringSession || !user) return;
    // Do not prompt on first paint; use an existing fix if permission was already granted.
    void captureLocation(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRestoringSession, Boolean(user)]);

  if (isRestoringSession) {
    return (
      <View style={[styles.keyboardView, { alignItems: 'center', justifyContent: 'center' }]}>
        <ActivityIndicator color={AbhedyaColors.primaryNavy} size="large" />
      </View>
    );
  }

  if (!user) {
    return <Redirect href="/auth/welcome" />;
  }

  if (!user.isProfileComplete) {
    return <Redirect href="/auth/profile-setup" />;
  }

  const isEditingExisting = Boolean(user.isHouseholdComplete);

  const validate = (): boolean => {
    const errs: Record<string, string> = {};

    if (addressLine1.trim().length < 3) {
      errs.addressLine1 = 'Street address must be at least 3 characters.';
    }
    if (city.trim().length < 2) {
      errs.city = 'City / Town / Village is required.';
    }
    if (district.trim().length < 2) {
      errs.district = 'District is required.';
    }
    if (state.trim().length < 2) {
      errs.state = 'State is required.';
    }
    const cleanPin = pinCode.replace(/\D/g, '');
    if (cleanPin.length !== 6) {
      errs.pinCode = 'Please enter a valid 6-digit PIN code.';
    }

    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleAddMember = () => {
    setAddMemberError(null);
    if (!newMemberName.trim()) {
      setAddMemberError('Please enter the member’s name.');
      return;
    }
    if (!newMemberRelation.trim()) {
      setAddMemberError('Please specify a relationship (e.g. Spouse, Child, Parent).');
      return;
    }
    if (newMemberRelation.trim().toLowerCase() === 'self') {
      setAddMemberError('Only the primary account holder can be “Self”. Choose another relationship.');
      return;
    }

    const newMember: HouseholdMember = {
      id: `mem_${Date.now()}`,
      fullName: newMemberName.trim(),
      relationship: newMemberRelation.trim(),
      age: newMemberAge ? Number(newMemberAge) : undefined,
      hasSpecialNeeds: newMemberVulnerabilities.length > 0,
      vulnerabilities: newMemberVulnerabilities,
    };

    setMembers((prev) => [...prev, newMember]);
    setNewMemberName('');
    setNewMemberRelation('');
    setNewMemberAge('');
    setNewMemberVulnerabilities([]);
    setAddMemberError(null);
    setIsAddingMember(false);
  };

  const handleCancelAddMember = () => {
    setNewMemberName('');
    setNewMemberRelation('');
    setNewMemberAge('');
    setNewMemberVulnerabilities([]);
    setAddMemberError(null);
    setIsAddingMember(false);
  };

  const toggleMemberNeeds = (memberId: string, value: Vulnerability) => {
    setMembers((prev) =>
      prev.map((m) =>
        m.id === memberId
          ? (() => {
              const vulnerabilities = toggleVulnerability(m.vulnerabilities, value);
              return { ...m, vulnerabilities, hasSpecialNeeds: vulnerabilities.length > 0 };
            })()
          : m
      )
    );
  };

  const handleRemoveMember = (id: string) => {
    if (members.length <= 1) {
      setFormError('A household must have at least one primary resident.');
      return;
    }
    setMembers((prev) => prev.filter((m) => m.id !== id));
  };

  const handleCompleteRegistration = async () => {
    if (submittingRef.current || isLoading) return;
    setFormError(null);
    if (!validate()) {
      setFormError('Please fill in the required location fields before registering.');
      return;
    }

    submittingRef.current = true;
    try {
      // Ask for permission only when the citizen submits, so the form is not interrupted.
      const loc = location ?? (await captureLocation(true));

      await registerHousehold({
        addressLine1: addressLine1.trim(),
        city: city.trim(),
        district: district.trim(),
        state: state.trim(),
        pinCode: pinCode.replace(/\D/g, ''),
        location: loc ?? null,
        members: members.map((m) => {
          const relationship = isSelfMember(m) ? 'Self' : m.relationship.trim();
          const vulnerabilities = m.vulnerabilities ?? [];
          return {
            fullName: m.fullName.trim(),
            relationship,
            age: m.age,
            hasSpecialNeeds: vulnerabilities.length > 0,
            vulnerabilities,
            phone: m.phone || undefined,
          };
        }),
      });

      // Navigate directly: Alert.alert button callbacks do not fire on web.
      if (isEditingExisting && router.canGoBack()) {
        router.back();
      } else {
        router.replace('/(tabs)');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Registration failed. Please try again.';
      setFormError(msg);
    } finally {
      submittingRef.current = false;
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.keyboardView}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom + Spacing.lg }]}>
        {/* Navigation Bar */}
        <View style={styles.navBar}>
          <Pressable
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/auth/profile-setup'))}
            style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
            accessibilityRole="button"
          >
            <SymbolView
              name={icon('chevron.left', 'arrow_back', 'arrow_back')}
              tintColor={AbhedyaColors.textPrimary}
              size={22}
            />
          </Pressable>
          <View style={styles.stepBadge}>
            <Text style={styles.stepBadgeText}>
              {isEditingExisting ? 'Update Household' : 'Step 2 of 2'}
            </Text>
          </View>
          <View style={styles.navPlaceholder} />
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* Header Block */}
          <View style={styles.headerBlock}>
            <Text style={styles.title}>Household & Person Registry</Text>
            <Text style={styles.subtitle}>
              Register your dwelling location and household members so rescue teams know who to account for during evacuations.
            </Text>
          </View>

          {/* Central Person Registry Note */}
          <View style={styles.registryNotice}>
            <View style={styles.registryNoticeHeader}>
              <SymbolView
                name={icon('info.circle.fill', 'info', 'info')}
                tintColor={AbhedyaColors.warningAmber}
                size={18}
              />
              <Text style={styles.registryNoticeTitle}>Registry Verification Notice</Text>
            </View>
            <Text style={styles.registryNoticeText}>
              Submissions here are classified as <Text style={styles.boldText}>Self-Reported</Text>. ResQTech does not assume household members are verified until district disaster authorities or field officers authenticate coordinates during rescue operations.
            </Text>
          </View>

          {formError ? (
            <Banner
              variant="danger"
              title="Could not complete registration"
              message={formError}
              onDismiss={() => setFormError(null)}
              style={{ marginBottom: Spacing.md }}
            />
          ) : null}

          {/* Device location (attached to the household record) */}
          <View style={[styles.sectionCard, { marginBottom: Spacing.lg }]}>
            <View style={styles.locationHeader}>
              <View style={styles.locationTitleGroup}>
                <SymbolView
                  name={icon('location.fill', 'location_on', 'location_on')}
                  tintColor={location ? AbhedyaColors.safeGreen : AbhedyaColors.infoBlue}
                  size={18}
                />
                <Text style={styles.sectionTitle}>House GPS location</Text>
              </View>
              <StatusBadge
                variant={location ? 'safe' : 'warning'}
                label={location ? 'Captured' : 'Optional'}
              />
            </View>
            <Text style={styles.locationStatusText}>
              {location
                ? `Saved position: ${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}. This lets rescuers map your household to a hazard zone.`
                : 'No GPS position is attached yet. The typed address can still be used, but a mapped position improves rescue accuracy.'}
            </Text>
            {locationMessage ? (
              <Text style={styles.locationMessage}>{locationMessage}</Text>
            ) : null}
            <SecondaryButton
              label={locating ? 'Detecting location…' : 'Detect my location'}
              onPress={() => void captureLocation(true)}
              disabled={locating}
              style={{ marginTop: Spacing.sm }}
            />
          </View>

          {/* Location Details Card */}
          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>Dwelling Location</Text>

            <InputField
              label="Household Address / House No."
              required
              value={addressLine1}
              onChangeText={(text) => {
                setAddressLine1(text);
                if (errors.addressLine1) setErrors((prev) => ({ ...prev, addressLine1: '' }));
              }}
              placeholder="e.g. #42, Main Road, Block 4"
              error={errors.addressLine1}
            />

            <View style={styles.rowTwoCols}>
              <View style={styles.flexOne}>
                <InputField
                  label="City / Village"
                  required
                  value={city}
                  onChangeText={(text) => {
                    setCity(text);
                    if (errors.city) setErrors((prev) => ({ ...prev, city: '' }));
                  }}
                  placeholder="e.g. Bengaluru"
                  error={errors.city}
                />
              </View>
              <View style={styles.flexOne}>
                <InputField
                  label="District"
                  required
                  value={district}
                  onChangeText={(text) => {
                    setDistrict(text);
                    if (errors.district) setErrors((prev) => ({ ...prev, district: '' }));
                  }}
                  placeholder="e.g. Bengaluru Urban"
                  error={errors.district}
                />
              </View>
            </View>

            <View style={styles.rowTwoCols}>
              <View style={styles.flexOne}>
                <InputField
                  label="PIN Code"
                  required
                  value={pinCode}
                  onChangeText={(text) => {
                    setPinCode(text.replace(/\D/g, ''));
                    if (errors.pinCode) setErrors((prev) => ({ ...prev, pinCode: '' }));
                  }}
                  placeholder="e.g. 560095"
                  keyboardType="number-pad"
                  maxLength={6}
                  error={errors.pinCode}
                />
              </View>
              <View style={styles.flexOne}>
                <InputField
                  label="State"
                  required
                  value={state}
                  onChangeText={(text) => {
                    setState(text);
                    if (errors.state) setErrors((prev) => ({ ...prev, state: '' }));
                  }}
                  placeholder="Karnataka"
                  error={errors.state}
                />
              </View>
            </View>
          </View>

          {/* Household Members Card */}
          <View style={[styles.sectionCard, { marginTop: Spacing.lg }]}>
            <View style={styles.membersHeader}>
              <View>
                <Text style={styles.sectionTitle}>Household Members</Text>
                <Text style={styles.membersCountSubtitle}>
                  {members.length} {members.length === 1 ? 'member' : 'members'} accounted for
                </Text>
              </View>
              <StatusBadge
                variant={user.household?.isVerifiedByRescuers ? 'safe' : 'warning'}
                label={user.household?.isVerifiedByRescuers ? 'Panchayat Verified' : 'Self-Reported'}
              />
            </View>

            {/* List of members */}
            {members.map((m, idx) => {
              const self = isSelfMember(m);
              const needs = (m.vulnerabilities ?? []).map((v) =>
                VULNERABILITY_LABELS[v as Vulnerability] ?? v
              );
              return (
                <View key={m.id} style={styles.memberRow}>
                  <View style={styles.memberAvatar}>
                    <Text style={styles.memberAvatarText}>{idx + 1}</Text>
                  </View>
                  <View style={styles.memberInfo}>
                    <Text style={styles.memberName}>{m.fullName}</Text>
                    <Text style={styles.memberMeta}>
                      {m.relationship} {m.age ? `· ${m.age} yrs` : ''}
                    </Text>
                    {needs.length > 0 ? (
                      <Text style={styles.memberNeeds}>Access needs: {needs.join(', ')}</Text>
                    ) : null}
                  </View>
                  {!self ? (
                    <Pressable
                      onPress={() => handleRemoveMember(m.id)}
                      style={styles.deleteMemberBtn}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${m.fullName}`}
                    >
                      <SymbolView
                        name={icon('trash.fill', 'delete', 'delete')}
                        tintColor={AbhedyaColors.emergencyRed}
                        size={18}
                      />
                    </Pressable>
                  ) : (
                    <Text style={styles.primaryBadge}>Primary</Text>
                  )}
                </View>
              );
            })}

            {/* The primary citizen's own access needs */}
            {selfMember ? (
              <View style={styles.needsBlock}>
                <Text style={styles.needsTitle}>Your access needs (optional)</Text>
                <Text style={styles.needsHint}>
                  Rescuers prioritise people who may need extra help during an evacuation.
                </Text>
                <View style={styles.needsChips}>
                  {VULNERABILITIES.map((v) => {
                    const selected = (selfMember.vulnerabilities ?? []).includes(v);
                    return (
                      <Pressable
                        key={v}
                        onPress={() => toggleMemberNeeds(selfMember.id, v)}
                        style={({ pressed }) => [
                          styles.needChip,
                          selected && styles.needChipSelected,
                          pressed && styles.pressed,
                        ]}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: selected }}
                      >
                        <Text style={[styles.needChipText, selected && styles.needChipTextSelected]}>
                          {VULNERABILITY_LABELS[v]}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}

            {/* Add Member Form or Button */}
            {isAddingMember ? (
              <View style={styles.addMemberForm}>
                <Text style={styles.addMemberTitle}>Add Household Resident</Text>
                <InputField
                  label="Member Full Name"
                  required
                  value={newMemberName}
                  onChangeText={setNewMemberName}
                  placeholder="e.g. Priya Sharma"
                />
                <View style={styles.rowTwoCols}>
                  <View style={styles.flexOne}>
                    <InputField
                      label="Relationship"
                      required
                      value={newMemberRelation}
                      onChangeText={setNewMemberRelation}
                      placeholder="e.g. Spouse / Child"
                    />
                  </View>
                  <View style={styles.flexOne}>
                    <InputField
                      label="Age"
                      value={newMemberAge}
                      onChangeText={(t) => setNewMemberAge(t.replace(/\D/g, ''))}
                      placeholder="e.g. 8"
                      keyboardType="number-pad"
                      maxLength={3}
                    />
                  </View>
                </View>

                <Text style={styles.subLabel}>Access needs (optional)</Text>
                <View style={styles.needsChips}>
                  {VULNERABILITIES.map((v) => {
                    const selected = newMemberVulnerabilities.includes(v);
                    return (
                      <Pressable
                        key={v}
                        onPress={() => setNewMemberVulnerabilities((prev) => toggleVulnerability(prev, v))}
                        style={({ pressed }) => [
                          styles.needChip,
                          selected && styles.needChipSelected,
                          pressed && styles.pressed,
                        ]}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: selected }}
                      >
                        <Text style={[styles.needChipText, selected && styles.needChipTextSelected]}>
                          {VULNERABILITY_LABELS[v]}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <View style={styles.rowTwoCols}>
                  <View style={styles.flexOne}>
                    <SecondaryButton
                      label="Cancel"
                      onPress={handleCancelAddMember}
                    />
                  </View>
                  <View style={styles.flexOne}>
                    <PrimaryButton
                      label="Confirm Add"
                      onPress={handleAddMember}
                    />
                  </View>
                </View>
                {addMemberError ? (
                  <Banner
                    variant="danger"
                    message={addMemberError}
                    onDismiss={() => setAddMemberError(null)}
                    style={{ marginTop: Spacing.sm }}
                  />
                ) : null}
              </View>
            ) : (
              <SecondaryButton
                label="+ Add Another Family Member"
                onPress={() => {
                  setAddMemberError(null);
                  setIsAddingMember(true);
                }}
                style={styles.addMemberCTA}
              />
            )}
          </View>
        </ScrollView>

        {/* Footer Actions */}
        <View style={styles.footerContainer}>
          <PrimaryButton
            label={
              isLoading
                ? 'Saving Household…'
                : isEditingExisting
                  ? 'Save Household Changes'
                  : 'Complete Registration →'
            }
            onPress={() => void handleCompleteRegistration()}
            disabled={isLoading}
          />
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  keyboardView: {
    flex: 1,
    backgroundColor: AbhedyaColors.background,
  },
  root: {
    flex: 1,
    justifyContent: 'space-between',
  },
  navBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.base,
    paddingVertical: Spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: AbhedyaColors.borderLight,
    backgroundColor: AbhedyaColors.surface,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: Radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.7,
  },
  stepBadge: {
    backgroundColor: AbhedyaColors.primaryNavy,
    paddingVertical: Spacing.xs,
    paddingHorizontal: Spacing.sm,
    borderRadius: Radii.full,
  },
  stepBadgeText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textOnDark,
  },
  navPlaceholder: {
    width: 40,
  },
  scrollContent: {
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.lg,
    paddingBottom: Spacing.xxl,
  },
  headerBlock: {
    marginBottom: Spacing.md,
  },
  title: {
    fontSize: FontSize.xl,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textPrimary,
  },
  subtitle: {
    fontSize: FontSize.sm,
    color: AbhedyaColors.textSecondary,
    marginTop: Spacing.xs,
    lineHeight: FontSize.sm * 1.5,
  },
  registryNotice: {
    backgroundColor: AbhedyaColors.warningAmberLight,
    borderRadius: Radii.lg,
    padding: Spacing.md,
    borderWidth: 1,
    borderColor: '#FDE68A',
    marginBottom: Spacing.lg,
  },
  registryNoticeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    marginBottom: Spacing.xs,
  },
  registryNoticeTitle: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.warningAmber,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  registryNoticeText: {
    fontSize: FontSize.xs,
    color: '#92400E',
    lineHeight: FontSize.xs * 1.55,
  },
  boldText: {
    fontWeight: FontWeight.bold,
  },
  sectionCard: {
    backgroundColor: AbhedyaColors.surface,
    borderRadius: Radii.xl,
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
    padding: Spacing.base,
    ...Shadows.sm,
  },
  sectionTitle: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textPrimary,
  },
  locationHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
    marginBottom: Spacing.xs,
  },
  locationTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    flex: 1,
  },
  locationStatusText: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
    lineHeight: FontSize.xs * 1.55,
  },
  locationMessage: {
    marginTop: Spacing.xs,
    fontSize: FontSize.xs,
    color: AbhedyaColors.infoBlue,
    lineHeight: FontSize.xs * 1.55,
  },
  subLabel: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.textPrimary,
    marginTop: Spacing.sm,
    marginBottom: Spacing.xs,
  },
  memberNeeds: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.warningAmber,
    marginTop: 2,
  },
  needsBlock: {
    backgroundColor: AbhedyaColors.surfaceElevated,
    borderRadius: Radii.lg,
    padding: Spacing.md,
    marginTop: Spacing.sm,
    marginBottom: Spacing.sm,
  },
  needsTitle: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textPrimary,
  },
  needsHint: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
    marginTop: 2,
    marginBottom: Spacing.sm,
    lineHeight: FontSize.xs * 1.5,
  },
  needsChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.xs,
  },
  needChip: {
    borderRadius: Radii.full,
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
    backgroundColor: AbhedyaColors.surface,
    paddingVertical: Spacing.xs,
    paddingHorizontal: Spacing.sm,
  },
  needChipSelected: {
    backgroundColor: AbhedyaColors.primaryNavy,
    borderColor: AbhedyaColors.primaryNavy,
  },
  needChipText: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
    fontWeight: FontWeight.medium,
  },
  needChipTextSelected: {
    color: AbhedyaColors.textOnDark,
    fontWeight: FontWeight.bold,
  },
  membersCountSubtitle: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
    marginTop: 2,
  },
  membersHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: Spacing.md,
  },
  rowTwoCols: {
    flexDirection: 'row',
    gap: Spacing.md,
  },
  flexOne: {
    flex: 1,
  },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: AbhedyaColors.surfaceElevated,
    borderRadius: Radii.lg,
    padding: Spacing.md,
    marginBottom: Spacing.sm,
    borderWidth: 1,
    borderColor: AbhedyaColors.borderLight,
  },
  memberAvatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: AbhedyaColors.primaryNavy,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: Spacing.md,
  },
  memberAvatarText: {
    color: AbhedyaColors.textOnDark,
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
  },
  memberInfo: {
    flex: 1,
  },
  memberName: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textPrimary,
  },
  memberMeta: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
    marginTop: 2,
  },
  primaryBadge: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.safeGreen,
    backgroundColor: AbhedyaColors.safeGreenLight,
    paddingVertical: 2,
    paddingHorizontal: Spacing.xs + 2,
    borderRadius: Radii.sm,
  },
  deleteMemberBtn: {
    padding: Spacing.xs,
  },
  addMemberCTA: {
    marginTop: Spacing.sm,
  },
  addMemberForm: {
    backgroundColor: AbhedyaColors.surfaceElevated,
    borderRadius: Radii.lg,
    padding: Spacing.base,
    marginTop: Spacing.sm,
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
  },
  addMemberTitle: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textPrimary,
    marginBottom: Spacing.sm,
  },
  footerContainer: {
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.md,
    borderTopWidth: 1,
    borderTopColor: AbhedyaColors.borderLight,
    backgroundColor: AbhedyaColors.surface,
    ...Shadows.sm,
  },
});
