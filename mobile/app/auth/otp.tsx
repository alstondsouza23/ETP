/**
 * Abhedya (ResQTech) — OTP Verification & Person Registry Claim Screen
 *
 * Features:
 *   - 6-digit visual OTP boxes with full paste & SMS autofill support
 *   - Masked Indian mobile number (+91 98•••• ••10)
 *   - Resend countdown timer (30s) and OTP validity window (5m)
 *   - Distinct handling for Log In (`mode=login`) vs Get Started (`mode=signup`)
 *   - Person Registry claim confirmation card when an unclaimed Panchayat record is linked
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AbhedyaColors } from '@/constants/Colors';
import { FontSize, FontWeight, Radii, Shadows, Spacing } from '@/constants/Theme';
import { icon } from '@/constants/Icons';
import { PrimaryButton } from '@/components/ui/PrimaryButton';
import { SecondaryButton } from '@/components/ui/SecondaryButton';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { Banner } from '@/components/ui/Banner';
import { useAuth } from '@/hooks/useAuth';
import type { AuthMode, User } from '@/types/auth';

const RESEND_INTERVAL_SECONDS = 30;
const OTP_LENGTH = 6;

/** Mask a 10-digit Indian phone number: +91 98•••• ••10 */
function maskIndianPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(-10);
  if (digits.length !== 10) return `+91 ${raw}`;
  return `+91 ${digits.slice(0, 2)}•••• ••${digits.slice(8, 10)}`;
}

export default function OTPVerificationScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    phone?: string;
    mode?: string;
    inRegistry?: string;
    hasUnclaimedRegistry?: string;
    hasExistingAccount?: string;
    devMockOTP?: string;
  }>();

  const phone = (params.phone || '').replace(/\D/g, '').slice(-10);
  const mode: AuthMode = params.mode === 'signup' ? 'signup' : 'login';
  const isSignUp = mode === 'signup';
  const inRegistry = params.inRegistry === '1';
  const hasUnclaimedRegistry = params.hasUnclaimedRegistry === '1';
  const hasExistingAccount = params.hasExistingAccount === '1';

  const { verifyOTP, requestOTP, isLoading } = useAuth();

  const [devMockOTP, setDevMockOTP] = useState(params.devMockOTP || '');
  const [otp, setOtp] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [secondsRemaining, setSecondsRemaining] = useState(RESEND_INTERVAL_SECONDS);
  const [isResending, setIsResending] = useState(false);
  const [resendNotice, setResendNotice] = useState<string | null>(null);
  const [claimedUser, setClaimedUser] = useState<User | null>(null);

  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const verifyingRef = useRef(false);

  // Countdown timer for Resend Code
  useEffect(() => {
    if (secondsRemaining <= 0) return;
    const timer = setInterval(() => {
      setSecondsRemaining((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [secondsRemaining]);

  if (!phone || phone.length !== 10) {
    return <Redirect href="/auth/welcome" />;
  }

  const handleVerify = async (codeToVerify?: string) => {
    if (verifyingRef.current || isLoading) return;
    const code = (codeToVerify ?? otp).replace(/\D/g, '').trim();

    if (code.length !== OTP_LENGTH) {
      setError('Please enter all 6 digits of the verification code.');
      return;
    }

    setError(null);
    setResendNotice(null);
    verifyingRef.current = true;

    try {
      const result = await verifyOTP(phone, code);

      if (result.success && result.user) {
        const verifiedUser = result.user;

        // Case 1: New user flow claimed an existing pre-seeded Panchayat Person Registry record
        if (result.newlyClaimed && isSignUp) {
          setClaimedUser(verifiedUser);
          return;
        }

        // Case 2: Account is already fully onboarded (Existing user login or Registry claim on login)
        if (verifiedUser.isProfileComplete && verifiedUser.isHouseholdComplete) {
          router.replace('/(tabs)');
          return;
        }

        // Case 3: Profile is already complete, only household setup remains
        if (verifiedUser.isProfileComplete && !verifiedUser.isHouseholdComplete) {
          router.replace('/auth/household-setup');
          return;
        }

        // Case 4: Needs profile setup (Step 1 of 2)
        router.replace({
          pathname: '/auth/profile-setup',
          params: { from: mode },
        });
      } else {
        setError(result.message || 'Verification failed. Please check the code and try again.');
      }
    } finally {
      verifyingRef.current = false;
    }
  };

  const handleResend = async () => {
    if (secondsRemaining > 0 || isResending || isLoading) return;
    setIsResending(true);
    setError(null);
    setResendNotice(null);

    try {
      const result = await requestOTP(phone);
      if (result.success) {
        setOtp('');
        setSecondsRemaining(RESEND_INTERVAL_SECONDS);
        if (result.devMockOTP) {
          setDevMockOTP(result.devMockOTP);
          setResendNotice(`A new development code was generated: ${result.devMockOTP}`);
        } else {
          setResendNotice('A new 6-digit verification code has been dispatched by SMS.');
        }
      } else {
        setError(result.message);
      }
    } finally {
      setIsResending(false);
    }
  };

  // If a "Get Started" user just claimed an existing Panchayat Person Registry record,
  // show the claimed identity & household summary so they can confirm or add an emergency contact.
  if (claimedUser) {
    const hh = claimedUser.household;
    const members = hh?.members ?? [];
    return (
      <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom + Spacing.md }]}>
        <View style={styles.navBar}>
          <View style={styles.navPlaceholder} />
          <Text style={styles.navTitle}>Person Registry Match</Text>
          <View style={styles.navPlaceholder} />
        </View>

        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          <View style={styles.claimedCard}>
            <View style={styles.claimedIconBadge}>
              <SymbolView
                name={icon('checkmark.shield.fill', 'verified_user', 'verified_user')}
                tintColor={AbhedyaColors.safeGreen}
                size={34}
              />
            </View>
            <StatusBadge variant="safe" label="Panchayat Registry Record Linked" />
            <Text style={styles.claimedTitle}>
              Welcome, {claimedUser.profile?.fullName || 'Citizen'}
            </Text>
            <Text style={styles.claimedSubtitle}>
              We found your pre-registered record in the Central Person Registry and linked it to your mobile number ({maskIndianPhone(phone)}). No duplicate record was created.
            </Text>

            {hh ? (
              <View style={styles.claimedDetailsBox}>
                <Text style={styles.claimedSectionLabel}>LINKED HOUSEHOLD ({hh.householdCode || 'PANCHAYAT'})</Text>
                <Text style={styles.claimedAddress}>{hh.addressLine1}</Text>
                <Text style={styles.claimedMeta}>
                  {[hh.city, hh.district, hh.state].filter(Boolean).join(', ')}
                  {hh.pinCode ? ` · PIN ${hh.pinCode}` : ''}
                </Text>

                {members.length > 0 ? (
                  <View style={styles.claimedMembersList}>
                    <Text style={styles.claimedSectionLabel}>
                      HOUSEHOLD MEMBERS ({members.length})
                    </Text>
                    {members.map((m) => (
                      <View key={m.id} style={styles.claimedMemberRow}>
                        <Text style={styles.claimedMemberName}>
                          {m.fullName} {m.isMe ? '(You)' : ''}
                        </Text>
                        <Text style={styles.claimedMemberRel}>
                          {m.relationship || 'Member'}
                          {m.age ? ` · ${m.age} yrs` : ''}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>
        </ScrollView>

        <View style={styles.footerContainer}>
          <PrimaryButton
            label="Continue to Home Dashboard →"
            onPress={() => router.replace('/(tabs)')}
          />
          <SecondaryButton
            label="Review Profile / Add Emergency Contact"
            onPress={() =>
              router.replace({
                pathname: '/auth/profile-setup',
                params: { from: 'claim' },
              })
            }
          />
        </View>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.keyboardView}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom + Spacing.md }]}>
        {/* Navigation Bar */}
        <View style={styles.navBar}>
          <Pressable
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/auth/login'))}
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
          <Text style={styles.navTitle}>Verify Mobile Number</Text>
          <View style={styles.navPlaceholder} />
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* Header Block */}
          <View style={styles.headerBlock}>
            <Text style={styles.title}>Enter 6-digit verification code</Text>
            <View style={styles.phoneRow}>
              <Text style={styles.subtitle}>
                Sent to <Text style={styles.phoneHighlight}>{maskIndianPhone(phone)}</Text>
              </Text>
              <Pressable
                onPress={() => (router.canGoBack() ? router.back() : router.replace('/auth/login'))}
                accessibilityRole="button"
                accessibilityLabel="Change mobile number"
              >
                <Text style={styles.changePhoneLink}>Change</Text>
              </Pressable>
            </View>
          </View>

          {/* Journey / Registry Context Banner */}
          {isSignUp && hasUnclaimedRegistry ? (
            <Banner
              variant="info"
              title="Person Registry record found"
              message="This mobile number matches a pre-registered Panchayat household. Verifying the code will claim and link your existing record."
              style={{ marginBottom: Spacing.md }}
            />
          ) : isSignUp && hasExistingAccount ? (
            <Banner
              variant="info"
              title="Account already registered"
              message="An account already exists for this number. Verifying the code will sign you in and restore your existing profile."
              style={{ marginBottom: Spacing.md }}
            />
          ) : !isSignUp && !hasExistingAccount && !inRegistry ? (
            <Banner
              variant="warning"
              title="No existing profile found yet"
              message="This number has not completed registration yet. After verifying the OTP, you will be guided to set up your profile."
              style={{ marginBottom: Spacing.md }}
            />
          ) : null}

          {/* Development vs Real SMS Delivery Notice */}
          {devMockOTP ? (
            <View style={styles.devBanner}>
              <View style={styles.devBannerHeader}>
                <StatusBadge variant="warning" label="Development SMS Mode" />
              </View>
              <Text style={styles.devBannerText}>
                SMS gateway is set to <Text style={styles.devCodeText}>development</Text>. Enter the server-generated verification code:{' '}
                <Text style={styles.devCodeText}>{devMockOTP}</Text>
              </Text>
            </View>
          ) : (
            <View style={styles.devBanner}>
              <StatusBadge variant="safe" label="SMS Verification Dispatched" />
              <Text style={styles.devBannerText}>
                A 6-digit one-time code was sent via SMS. The code is valid for 5 minutes.
              </Text>
            </View>
          )}

          {resendNotice ? (
            <Banner
              variant="info"
              message={resendNotice}
              onDismiss={() => setResendNotice(null)}
              style={{ marginBottom: Spacing.md }}
            />
          ) : null}

          {error ? (
            <Banner
              variant="danger"
              title="Verification failed"
              message={error}
              onDismiss={() => setError(null)}
              style={{ marginBottom: Spacing.md }}
            />
          ) : null}

          {/* 6-Digit Visual OTP Input with Overlaid Native TextInput for Paste & Autofill */}
          <View style={styles.otpSection}>
            <Pressable
              onPress={() => inputRef.current?.focus()}
              style={styles.otpBoxesContainer}
              accessibilityRole="none"
            >
              {Array.from({ length: OTP_LENGTH }).map((_, index) => {
                const digit = otp[index] ?? '';
                const isCurrent = index === otp.length || (otp.length === OTP_LENGTH && index === OTP_LENGTH - 1);
                return (
                  <View
                    key={index}
                    style={[
                      styles.otpDigitBox,
                      isCurrent && styles.otpDigitBoxFocused,
                      Boolean(digit) && styles.otpDigitBoxFilled,
                      Boolean(error) && styles.otpDigitBoxError,
                    ]}
                  >
                    <Text style={styles.otpDigitText}>{digit}</Text>
                  </View>
                );
              })}

              <TextInput
                ref={inputRef}
                value={otp}
                onChangeText={(text) => {
                  const cleaned = text.replace(/\D/g, '').slice(0, OTP_LENGTH);
                  setOtp(cleaned);
                  if (error) setError(null);
                  if (cleaned.length === OTP_LENGTH) {
                    void handleVerify(cleaned);
                  }
                }}
                keyboardType="number-pad"
                maxLength={OTP_LENGTH}
                autoComplete="one-time-code"
                textContentType="oneTimeCode"
                style={styles.hiddenOtpInput}
                autoFocus
                accessibilityLabel="6-digit OTP verification code"
              />
            </Pressable>

            <Text style={styles.pasteHint}>
              Tip: You can type or paste the full 6-digit code directly.
            </Text>

            {/* Resend Timer & Button */}
            <View style={styles.resendContainer}>
              <Text style={styles.resendInfo}>Didn't receive the code?</Text>
              {secondsRemaining > 0 ? (
                <Text style={styles.countdownText}>Resend available in {secondsRemaining}s</Text>
              ) : (
                <Pressable
                  onPress={() => void handleResend()}
                  disabled={isResending || isLoading}
                  style={({ pressed }) => [pressed && styles.pressed]}
                  accessibilityRole="button"
                  accessibilityLabel="Resend verification code"
                >
                  <Text style={styles.resendActionText}>
                    {isResending ? 'Sending new code…' : 'Resend Code'}
                  </Text>
                </Pressable>
              )}
            </View>
          </View>
        </ScrollView>

        {/* Action Button */}
        <View style={styles.footerContainer}>
          <PrimaryButton
            label={
              isLoading
                ? 'Verifying Code…'
                : isSignUp
                  ? 'Verify & Continue →'
                  : 'Verify & Log In →'
            }
            onPress={() => void handleVerify()}
            disabled={isLoading || otp.length !== OTP_LENGTH}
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
    backgroundColor: AbhedyaColors.background,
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
    paddingTop: Spacing.xl,
    paddingBottom: Spacing.xl,
  },
  headerBlock: {
    marginBottom: Spacing.lg,
  },
  title: {
    fontSize: FontSize.xxl,
    fontWeight: FontWeight.extrabold,
    color: AbhedyaColors.textPrimary,
  },
  phoneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: Spacing.xs,
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  subtitle: {
    fontSize: FontSize.base,
    color: AbhedyaColors.textSecondary,
    lineHeight: FontSize.base * 1.45,
  },
  phoneHighlight: {
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textPrimary,
  },
  changePhoneLink: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.primaryNavy,
    textDecorationLine: 'underline',
  },
  devBanner: {
    backgroundColor: AbhedyaColors.surfaceElevated,
    borderRadius: Radii.lg,
    padding: Spacing.base,
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
    marginBottom: Spacing.lg,
    gap: Spacing.xs,
  },
  devBannerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  devBannerText: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
    lineHeight: FontSize.xs * 1.5,
  },
  devCodeText: {
    fontWeight: FontWeight.extrabold,
    color: AbhedyaColors.primaryNavy,
  },
  otpSection: {
    alignItems: 'center',
    marginTop: Spacing.xs,
  },
  otpBoxesContainer: {
    position: 'relative',
    flexDirection: 'row',
    justifyContent: 'space-between',
    width: '100%',
    gap: Spacing.xs,
  },
  otpDigitBox: {
    flex: 1,
    height: 58,
    backgroundColor: AbhedyaColors.surface,
    borderWidth: 1.5,
    borderColor: AbhedyaColors.border,
    borderRadius: Radii.lg,
    alignItems: 'center',
    justifyContent: 'center',
    ...Shadows.sm,
  },
  otpDigitBoxFocused: {
    borderColor: AbhedyaColors.primaryNavy,
    borderWidth: 2,
  },
  otpDigitBoxFilled: {
    borderColor: AbhedyaColors.primaryNavy,
    backgroundColor: '#F8FAFC',
  },
  otpDigitBoxError: {
    borderColor: AbhedyaColors.emergencyRed,
    backgroundColor: '#FFF7F7',
  },
  otpDigitText: {
    fontSize: FontSize.xl,
    fontWeight: FontWeight.extrabold,
    color: AbhedyaColors.primaryNavy,
  },
  hiddenOtpInput: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    opacity: 0.01,
    fontSize: 16,
  },
  pasteHint: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textDisabled,
    marginTop: Spacing.sm,
  },
  resendContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    marginTop: Spacing.xl,
  },
  resendInfo: {
    fontSize: FontSize.sm,
    color: AbhedyaColors.textSecondary,
  },
  countdownText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.textDisabled,
  },
  resendActionText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.primaryNavy,
    textDecorationLine: 'underline',
  },
  claimedCard: {
    backgroundColor: AbhedyaColors.surface,
    borderRadius: Radii.xl,
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
    padding: Spacing.lg,
    alignItems: 'center',
    gap: Spacing.sm,
    ...Shadows.md,
  },
  claimedIconBadge: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: AbhedyaColors.safeGreenLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.xs,
  },
  claimedTitle: {
    fontSize: FontSize.xl,
    fontWeight: FontWeight.extrabold,
    color: AbhedyaColors.textPrimary,
    textAlign: 'center',
    marginTop: Spacing.xs,
  },
  claimedSubtitle: {
    fontSize: FontSize.sm,
    color: AbhedyaColors.textSecondary,
    textAlign: 'center',
    lineHeight: FontSize.sm * 1.5,
  },
  claimedDetailsBox: {
    width: '100%',
    backgroundColor: AbhedyaColors.surfaceElevated,
    borderRadius: Radii.lg,
    padding: Spacing.base,
    marginTop: Spacing.md,
    gap: Spacing.xs,
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
  },
  claimedSectionLabel: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textSecondary,
    letterSpacing: 0.6,
    marginTop: Spacing.xs,
  },
  claimedAddress: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textPrimary,
  },
  claimedMeta: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
  },
  claimedMembersList: {
    marginTop: Spacing.sm,
    paddingTop: Spacing.sm,
    borderTopWidth: 1,
    borderTopColor: AbhedyaColors.border,
    gap: Spacing.xs,
  },
  claimedMemberRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 3,
  },
  claimedMemberName: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.textPrimary,
  },
  claimedMemberRel: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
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
});
