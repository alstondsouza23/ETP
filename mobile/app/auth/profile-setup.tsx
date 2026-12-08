/**
 * Abhedya (ResQTech) — Profile Setup & Edit Screen
 *
 * Used in three contexts:
 *   1. Step 1 of 2 for new self-registered citizens (`!user.isHouseholdComplete`)
 *   2. Reviewing / adding an emergency contact after claiming a Panchayat Registry record (`from=claim`)
 *   3. Editing personal details or emergency contact from the Profile tab (`isEditingExisting`)
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AbhedyaColors } from '@/constants/Colors';
import { FontSize, FontWeight, Radii, Shadows, Spacing } from '@/constants/Theme';
import { icon } from '@/constants/Icons';
import { InputField } from '@/components/ui/InputField';
import { PrimaryButton } from '@/components/ui/PrimaryButton';
import { Banner } from '@/components/ui/Banner';
import { useAuth } from '@/hooks/useAuth';
import { Gender } from '@/types/auth';

const LANGUAGES = ['English', 'Hindi', 'Kannada', 'Tamil', 'Telugu', 'Malayalam'];
const GENDERS: { label: string; value: Gender }[] = [
  { label: 'Female', value: 'female' },
  { label: 'Male', value: 'male' },
  { label: 'Other', value: 'other' },
  { label: 'Prefer not to say', value: 'prefer_not_to_say' },
];
const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;

function sanitizeLocalPhone(raw: string | undefined): string {
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits.slice(0, 10);
}

export default function ProfileSetupScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ from?: string }>();
  const { user, isRestoringSession, updateProfile, isLoading } = useAuth();

  const [fullName, setFullName] = useState(user?.profile?.fullName || '');
  const [age, setAge] = useState(user?.profile?.age ? String(user.profile.age) : '');
  const [gender, setGender] = useState<Gender | undefined>(user?.profile?.gender);
  const [language, setLanguage] = useState(user?.profile?.preferredLanguage || 'English');
  const [contactName, setContactName] = useState(user?.profile?.emergencyContact?.name || '');
  const [contactPhone, setContactPhone] = useState(() =>
    sanitizeLocalPhone(user?.profile?.emergencyContact?.phone)
  );
  const [contactRelation, setContactRelation] = useState(
    user?.profile?.emergencyContact?.relation || ''
  );

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const hydratedRef = useRef(false);
  const submittingRef = useRef(false);

  // Hydrate initial values once user object is available
  useEffect(() => {
    if (!user?.profile || hydratedRef.current) return;
    hydratedRef.current = true;
    setFullName((prev) => prev || user.profile?.fullName || '');
    setAge((prev) => prev || (user.profile?.age ? String(user.profile.age) : ''));
    setGender((prev) => prev ?? user.profile?.gender);
    setLanguage((prev) => prev || user.profile?.preferredLanguage || 'English');
    setContactName((prev) => prev || user.profile?.emergencyContact?.name || '');
    setContactPhone((prev) => prev || sanitizeLocalPhone(user.profile?.emergencyContact?.phone));
    setContactRelation((prev) => prev || user.profile?.emergencyContact?.relation || '');
  }, [user]);

  if (isRestoringSession) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator color={AbhedyaColors.primaryNavy} size="large" />
      </View>
    );
  }

  if (!user) {
    return <Redirect href="/auth/welcome" />;
  }

  const isClaimReview = params.from === 'claim';
  const isFromLoginWithNewNumber = params.from === 'login';
  const isEditingExisting = Boolean(user.isHouseholdComplete || user.household);

  const validate = (): boolean => {
    const errs: Record<string, string> = {};

    if (fullName.trim().length < 2) {
      errs.fullName = 'Full name must be at least 2 characters.';
    }

    if (age.trim() !== '') {
      const n = Number(age);
      if (!Number.isInteger(n) || n < 1 || n > 125) {
        errs.age = 'Please enter a valid age between 1 and 125.';
      }
    }

    const hasAnyContactInput =
      contactName.trim().length > 0 ||
      contactPhone.replace(/\D/g, '').length > 0 ||
      contactRelation.trim().length > 0;

    if (hasAnyContactInput) {
      if (contactName.trim().length < 2) {
        errs.contactName = 'Emergency contact name must be at least 2 characters.';
      }
      const cleanContactPhone = sanitizeLocalPhone(contactPhone);
      if (!INDIAN_MOBILE_REGEX.test(cleanContactPhone)) {
        errs.contactPhone = 'Enter a valid 10-digit Indian mobile number (starting with 6–9).';
      } else if (user.phoneNumber && user.phoneNumber.endsWith(cleanContactPhone)) {
        errs.contactPhone = 'Emergency contact number should be a relative’s phone, not your own.';
      }
    }

    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleContinue = async () => {
    if (submittingRef.current || isLoading) return;
    setFormError(null);

    if (!validate()) {
      setFormError('Please check the highlighted fields before continuing.');
      return;
    }

    submittingRef.current = true;
    try {
      const cleanContactPhone = sanitizeLocalPhone(contactPhone);
      const hasContact = contactName.trim().length >= 2 && cleanContactPhone.length === 10;

      const updatedUser = await updateProfile({
        fullName: fullName.trim(),
        age: age.trim() ? Number(age.trim()) : undefined,
        gender,
        preferredLanguage: language,
        emergencyContact: hasContact
          ? {
              name: contactName.trim(),
              phone: `+91${cleanContactPhone}`,
              relation: contactRelation.trim() || undefined,
            }
          : undefined,
      });

      if (isClaimReview) {
        router.replace('/(tabs)');
      } else if (isEditingExisting || updatedUser.isHouseholdComplete) {
        if (router.canGoBack()) router.back();
        else router.replace('/(tabs)/profile');
      } else {
        router.push('/auth/household-setup');
      }
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Failed to save profile. Please try again.');
    } finally {
      submittingRef.current = false;
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.keyboardView}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom + Spacing.md }]}>
        {/* Top Navigation Bar */}
        <View style={styles.navBar}>
          {isEditingExisting && router.canGoBack() ? (
            <Pressable
              onPress={() => router.back()}
              style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Go back"
            >
              <SymbolView
                name={icon('chevron.left', 'arrow_back', 'arrow_back')}
                tintColor={AbhedyaColors.textPrimary}
                size={22}
              />
            </Pressable>
          ) : (
            <View style={styles.stepBadge}>
              <Text style={styles.stepBadgeText}>
                {isClaimReview ? 'Registry Claim' : isEditingExisting ? 'Edit Profile' : 'Step 1 of 2'}
              </Text>
            </View>
          )}
          <Text style={styles.navTitle}>
            {isClaimReview ? 'Confirm Profile' : isEditingExisting ? 'Personal Details' : 'Profile Setup'}
          </Text>
          <View style={styles.navPlaceholder} />
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* Header Block */}
          <View style={styles.headerBlock}>
            <Text style={styles.title}>Personal & Safety Details</Text>
            <Text style={styles.subtitle}>
              This information helps rescue teams identify you and notify your family emergency contact during an incident.
            </Text>
          </View>

          {isFromLoginWithNewNumber && !isEditingExisting ? (
            <Banner
              variant="info"
              title="Complete your new citizen profile"
              message="Your mobile number is verified. Because no existing record was found in the Person Registry, please set up your profile and household to continue."
              style={{ marginBottom: Spacing.md }}
            />
          ) : null}

          {isClaimReview ? (
            <Banner
              variant="info"
              title="Pre-filled from Person Registry"
              message="Your household is already linked. Confirm your name, preferred language, and optionally add an emergency contact."
              style={{ marginBottom: Spacing.md }}
            />
          ) : null}

          {formError ? (
            <Banner
              variant="danger"
              title="Could not save profile"
              message={formError}
              onDismiss={() => setFormError(null)}
              style={{ marginBottom: Spacing.md }}
            />
          ) : null}

          {/* Section: Citizen Info */}
          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>Citizen Information</Text>

            <InputField
              label="Full Name"
              required
              value={fullName}
              onChangeText={(text) => {
                setFullName(text);
                if (errors.fullName) setErrors((prev) => ({ ...prev, fullName: '' }));
              }}
              placeholder="e.g. Arjun Sharma"
              error={errors.fullName}
            />

            <View style={styles.rowTwoCols}>
              <View style={styles.flexOne}>
                <InputField
                  label="Age (Optional)"
                  value={age}
                  onChangeText={(text) => {
                    setAge(text.replace(/\D/g, ''));
                    if (errors.age) setErrors((prev) => ({ ...prev, age: '' }));
                  }}
                  placeholder="e.g. 34"
                  keyboardType="number-pad"
                  maxLength={3}
                  error={errors.age}
                />
              </View>
            </View>

            {/* Gender Selection */}
            <Text style={styles.subLabel}>Gender (Optional)</Text>
            <View style={styles.chipsRow}>
              {GENDERS.map((g) => (
                <Pressable
                  key={g.value}
                  onPress={() => setGender(gender === g.value ? undefined : g.value)}
                  style={({ pressed }) => [
                    styles.chip,
                    gender === g.value && styles.chipSelected,
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: gender === g.value }}
                >
                  <Text style={[styles.chipText, gender === g.value && styles.chipTextSelected]}>
                    {g.label}
                  </Text>
                </Pressable>
              ))}
            </View>

            {/* Language Selection */}
            <Text style={[styles.subLabel, { marginTop: Spacing.md }]}>Preferred Alert Language</Text>
            <View style={styles.chipsRow}>
              {LANGUAGES.map((lang) => (
                <Pressable
                  key={lang}
                  onPress={() => setLanguage(lang)}
                  style={({ pressed }) => [
                    styles.chip,
                    language === lang && styles.chipSelected,
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: language === lang }}
                >
                  <Text style={[styles.chipText, language === lang && styles.chipTextSelected]}>
                    {lang}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          {/* Section: Emergency Contact */}
          <View style={[styles.sectionCard, { marginTop: Spacing.lg }]}>
            <View style={styles.emergencyHeader}>
              <SymbolView
                name={icon('phone.circle.fill', 'phone', 'phone')}
                tintColor={AbhedyaColors.emergencyRed}
                size={22}
              />
              <Text style={styles.sectionTitle}>Emergency Contact (Optional)</Text>
            </View>
            <Text style={styles.sectionSubtitle}>
              A relative outside your household who can view your safety status and be notified by coordinators.
            </Text>

            <InputField
              label="Contact Full Name"
              value={contactName}
              onChangeText={(text) => {
                setContactName(text);
                if (errors.contactName) setErrors((prev) => ({ ...prev, contactName: '' }));
              }}
              placeholder="e.g. Priya Sharma"
              error={errors.contactName}
            />

            <InputField
              label="Contact Mobile Number"
              prefix="+91"
              value={contactPhone}
              onChangeText={(text) => {
                setContactPhone(sanitizeLocalPhone(text));
                if (errors.contactPhone) setErrors((prev) => ({ ...prev, contactPhone: '' }));
              }}
              placeholder="98765 00000"
              keyboardType="number-pad"
              maxLength={14}
              error={errors.contactPhone}
            />

            <InputField
              label="Relationship"
              value={contactRelation}
              onChangeText={setContactRelation}
              placeholder="e.g. Spouse / Parent / Sibling"
            />
          </View>
        </ScrollView>

        {/* Footer Actions */}
        <View style={styles.footerContainer}>
          <PrimaryButton
            label={
              isLoading
                ? 'Saving Profile…'
                : isClaimReview
                  ? 'Save & Open Home Dashboard →'
                  : isEditingExisting
                    ? 'Save Changes'
                    : 'Continue to Household Setup →'
            }
            onPress={() => void handleContinue()}
            disabled={isLoading}
          />
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    backgroundColor: AbhedyaColors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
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
  navTitle: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textPrimary,
  },
  navPlaceholder: {
    width: 60,
  },
  scrollContent: {
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.lg,
    paddingBottom: Spacing.xxl,
  },
  headerBlock: {
    marginBottom: Spacing.lg,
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
    marginBottom: Spacing.md,
  },
  emergencyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
  sectionSubtitle: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
    marginBottom: Spacing.md,
    lineHeight: FontSize.xs * 1.5,
  },
  rowTwoCols: {
    flexDirection: 'row',
    gap: Spacing.md,
  },
  flexOne: {
    flex: 1,
  },
  subLabel: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.textPrimary,
    marginBottom: Spacing.xs,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  chip: {
    backgroundColor: AbhedyaColors.surfaceElevated,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
    paddingVertical: Spacing.xs + 2,
    paddingHorizontal: Spacing.md,
  },
  chipSelected: {
    backgroundColor: AbhedyaColors.primaryNavy,
    borderColor: AbhedyaColors.primaryNavy,
  },
  chipText: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textPrimary,
    fontWeight: FontWeight.medium,
  },
  chipTextSelected: {
    color: AbhedyaColors.textOnDark,
    fontWeight: FontWeight.bold,
  },
  pressed: {
    opacity: 0.7,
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
