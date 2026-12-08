/**
 * Abhedya (ResQTech) — Phone Number Entry Screen
 *
 * Shared by both "Log In" (`mode=login`) and "Get Started" (`mode=signup`)
 * while preserving the citizen's selected journey and explaining what happens next.
 */

import React, { useRef, useState } from 'react';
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
import { registrationRedirect } from '@/hooks/useRegistrationGate';
import type { AuthMode } from '@/types/auth';

const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;

/** Normalize user-typed or pasted Indian phone input into up to 10 local digits. */
function sanitizePhoneInput(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits.slice(0, 10);
}

export default function LoginScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ mode?: string; phone?: string }>();
  const initialMode: AuthMode = params.mode === 'signup' ? 'signup' : 'login';

  const { user, isRestoringSession, requestOTP, isLoading } = useAuth();
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [phoneNumber, setPhoneNumber] = useState(() => sanitizePhoneInput(params.phone ?? ''));
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  if (isRestoringSession) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator color={AbhedyaColors.primaryNavy} size="large" />
      </View>
    );
  }

  if (user && registrationRedirect(user) === null) {
    return <Redirect href="/(tabs)" />;
  }

  const isSignUp = mode === 'signup';
  const cleanDigits = sanitizePhoneInput(phoneNumber);
  const isValidFormat = INDIAN_MOBILE_REGEX.test(cleanDigits);

  const validatePhone = (): boolean => {
    if (cleanDigits.length !== 10) {
      setFieldError('Enter a complete 10-digit Indian mobile number.');
      return false;
    }
    if (!INDIAN_MOBILE_REGEX.test(cleanDigits)) {
      setFieldError('Indian mobile numbers must begin with 6, 7, 8, or 9.');
      return false;
    }
    setFieldError(undefined);
    return true;
  };

  const handleContinue = async () => {
    if (submittingRef.current || isLoading) return;
    setBannerError(null);

    if (!validatePhone()) {
      return;
    }

    submittingRef.current = true;
    try {
      const result = await requestOTP(cleanDigits);

      if (result.success) {
        router.push({
          pathname: '/auth/otp',
          params: {
            phone: cleanDigits,
            mode,
            inRegistry: result.inRegistry ? '1' : '0',
            hasUnclaimedRegistry: result.hasUnclaimedRegistry ? '1' : '0',
            hasExistingAccount: result.hasExistingAccount ? '1' : '0',
            expiresIn: String(result.expiresInSeconds || 300),
            ...(result.devMockOTP ? { devMockOTP: result.devMockOTP } : {}),
          },
        });
      } else {
        setBannerError(result.message);
      }
    } finally {
      submittingRef.current = false;
    }
  };

  const toggleMode = (nextMode: AuthMode) => {
    if (nextMode === mode) return;
    setMode(nextMode);
    setFieldError(undefined);
    setBannerError(null);
  };

  return (
    <KeyboardAvoidingView
      style={styles.keyboardView}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom + Spacing.md }]}>
        {/* Top Navigation Bar */}
        <View style={styles.navBar}>
          <Pressable
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/auth/welcome'))}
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
          <Text style={styles.navTitle}>{isSignUp ? 'Get Started' : 'Log In'}</Text>
          <View style={styles.navPlaceholder} />
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* Mode Switcher Tabs */}
          <View style={styles.modeTabs} accessibilityRole="tablist">
            <Pressable
              onPress={() => toggleMode('login')}
              style={[styles.modeTab, !isSignUp && styles.modeTabActive]}
              accessibilityRole="tab"
              accessibilityState={{ selected: !isSignUp }}
            >
              <Text style={[styles.modeTabText, !isSignUp && styles.modeTabTextActive]}>
                Log In
              </Text>
            </Pressable>
            <Pressable
              onPress={() => toggleMode('signup')}
              style={[styles.modeTab, isSignUp && styles.modeTabActive]}
              accessibilityRole="tab"
              accessibilityState={{ selected: isSignUp }}
            >
              <Text style={[styles.modeTabText, isSignUp && styles.modeTabTextActive]}>
                Get Started
              </Text>
            </Pressable>
          </View>

          {/* Header Description */}
          <View style={styles.headerBlock}>
            <View style={styles.badgePill}>
              <SymbolView
                name={
                  isSignUp
                    ? icon('person.badge.plus', 'person_add', 'person_add')
                    : icon('person.crop.circle.badge.checkmark', 'verified_user', 'verified_user')
                }
                tintColor={AbhedyaColors.primaryNavy}
                size={14}
              />
              <Text style={styles.badgePillText}>
                {isSignUp ? 'NEW CITIZEN OR REGISTRY CLAIM' : 'EXISTING ACCOUNT ACCESS'}
              </Text>
            </View>

            <Text style={styles.title}>
              {isSignUp ? 'Create or claim your profile' : 'Log in to your account'}
            </Text>
            <Text style={styles.subtitle}>
              {isSignUp
                ? 'Verify your mobile number with a one-time code. We will automatically check the Panchayat Person Registry to claim an existing record or help you register.'
                : 'Enter your registered mobile number to receive a 6-digit verification code and restore your profile and household status.'}
            </Text>
          </View>

          {bannerError ? (
            <Banner
              variant="danger"
              title="Could not send verification code"
              message={bannerError}
              onDismiss={() => setBannerError(null)}
              style={{ marginBottom: Spacing.base }}
            />
          ) : null}

          {/* Phone Number Input Card */}
          <View style={styles.formCard}>
            <InputField
              label="Indian Mobile Number"
              required
              prefix="+91"
              value={phoneNumber}
              onChangeText={(text) => {
                setPhoneNumber(sanitizePhoneInput(text));
                if (fieldError) setFieldError(undefined);
                if (bannerError) setBannerError(null);
              }}
              onSubmitEditing={() => {
                if (isValidFormat && !isLoading) {
                  void handleContinue();
                }
              }}
              returnKeyType="send"
              placeholder="98765 43210"
              keyboardType="number-pad"
              maxLength={14}
              autoComplete="tel"
              textContentType="telephoneNumber"
              error={fieldError}
              helperText="10-digit mobile number starting with 6, 7, 8, or 9."
              autoFocus
            />

            {/* Journey Flow Explanation */}
            <View style={styles.journeyInfoBox}>
              <Text style={styles.journeyInfoTitle}>
                {isSignUp ? 'What happens next:' : 'Login flow:'}
              </Text>
              {isSignUp ? (
                <View style={styles.stepsList}>
                  <StepRow index="1" text="Verify your 6-digit SMS code." />
                  <StepRow
                    index="2"
                    text="If your number is in the Panchayat Person Registry, your pre-registered household is linked automatically."
                  />
                  <StepRow
                    index="3"
                    text="Otherwise, complete your personal profile and household registration in two quick steps."
                  />
                </View>
              ) : (
                <View style={styles.stepsList}>
                  <StepRow index="1" text="Verify your 6-digit SMS code." />
                  <StepRow
                    index="2"
                    text="Your existing citizen profile, household members, and rescue QR code are restored immediately."
                  />
                </View>
              )}
            </View>
          </View>
        </ScrollView>

        {/* Footer Actions */}
        <View style={styles.footerContainer}>
          <PrimaryButton
            label={
              isLoading
                ? 'Sending Verification Code…'
                : isSignUp
                  ? 'Send OTP to Get Started →'
                  : 'Send OTP to Log In →'
            }
            onPress={() => void handleContinue()}
            disabled={isLoading || cleanDigits.length < 10}
          />
          <Text style={styles.privacyNote}>
            Your phone number is used strictly for identity verification, family safety linking, and critical emergency alerts.
          </Text>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

function StepRow({ index, text }: { index: string; text: string }) {
  return (
    <View style={stepStyles.row}>
      <View style={stepStyles.badge}>
        <Text style={stepStyles.badgeText}>{index}</Text>
      </View>
      <Text style={stepStyles.text}>{text}</Text>
    </View>
  );
}

const stepStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
  },
  badge: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: AbhedyaColors.primaryNavy,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  badgeText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textOnDark,
  },
  text: {
    flex: 1,
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
    lineHeight: FontSize.xs * 1.5,
  },
});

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
  pressed: {
    opacity: 0.7,
  },
  navTitle: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textPrimary,
  },
  navPlaceholder: {
    width: 40,
  },
  scrollContent: {
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.lg,
    paddingBottom: Spacing.xl,
  },
  modeTabs: {
    flexDirection: 'row',
    backgroundColor: AbhedyaColors.surfaceElevated,
    borderRadius: Radii.lg,
    padding: 4,
    marginBottom: Spacing.lg,
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
  },
  modeTab: {
    flex: 1,
    paddingVertical: Spacing.sm,
    borderRadius: Radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeTabActive: {
    backgroundColor: AbhedyaColors.primaryNavy,
    ...Shadows.sm,
  },
  modeTabText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.textSecondary,
  },
  modeTabTextActive: {
    color: AbhedyaColors.textOnDark,
    fontWeight: FontWeight.bold,
  },
  headerBlock: {
    marginBottom: Spacing.lg,
  },
  badgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: Spacing.xs,
    backgroundColor: AbhedyaColors.surfaceElevated,
    paddingVertical: 4,
    paddingHorizontal: Spacing.sm,
    borderRadius: Radii.full,
    marginBottom: Spacing.sm,
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
  },
  badgePillText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.primaryNavy,
    letterSpacing: 0.5,
  },
  title: {
    fontSize: FontSize.xxl,
    fontWeight: FontWeight.extrabold,
    color: AbhedyaColors.textPrimary,
    lineHeight: FontSize.xxl * 1.2,
  },
  subtitle: {
    fontSize: FontSize.sm,
    color: AbhedyaColors.textSecondary,
    marginTop: Spacing.xs,
    lineHeight: FontSize.sm * 1.5,
  },
  formCard: {
    backgroundColor: AbhedyaColors.surface,
    borderRadius: Radii.xl,
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
    padding: Spacing.base,
    ...Shadows.sm,
  },
  journeyInfoBox: {
    backgroundColor: AbhedyaColors.surfaceElevated,
    borderRadius: Radii.lg,
    padding: Spacing.md,
    gap: Spacing.sm,
  },
  journeyInfoTitle: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textPrimary,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  stepsList: {
    gap: Spacing.sm,
  },
  footerContainer: {
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.md,
    borderTopWidth: 1,
    borderTopColor: AbhedyaColors.borderLight,
    backgroundColor: AbhedyaColors.surface,
    gap: Spacing.sm,
    ...Shadows.sm,
  },
  privacyNote: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textDisabled,
    textAlign: 'center',
    lineHeight: FontSize.xs * 1.5,
  },
});
