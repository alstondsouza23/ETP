/**
 * Abhedya (ResQTech) — Welcome & Onboarding Entry Screen
 *
 * Clearly separates two distinct citizen journeys:
 *   1. Already registered? → Log in to restore an existing account (`mode=login`)
 *   2. New to Abhedya?     → Create a profile or claim a Person Registry record (`mode=signup`)
 */

import React from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Redirect, router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AbhedyaColors } from '@/constants/Colors';
import { FontSize, FontWeight, Radii, Shadows, Spacing } from '@/constants/Theme';
import { icon } from '@/constants/Icons';
import { PrimaryButton } from '@/components/ui/PrimaryButton';
import { SecondaryButton } from '@/components/ui/SecondaryButton';
import { useAuth } from '@/hooks/useAuth';
import { registrationRedirect } from '@/hooks/useRegistrationGate';

export default function WelcomeScreen() {
  const insets = useSafeAreaInsets();
  const { user, isRestoringSession } = useAuth();

  if (isRestoringSession) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator color={AbhedyaColors.primaryNavy} size="large" />
      </View>
    );
  }

  // If the citizen already has a completed session, go straight to the dashboard.
  if (user && registrationRedirect(user) === null) {
    return <Redirect href="/(tabs)" />;
  }

  // If the citizen verified their phone earlier in this session but hasn't finished setup:
  const pendingStep = user ? registrationRedirect(user) : null;

  const handleLogin = () => {
    router.push({ pathname: '/auth/login', params: { mode: 'login' } });
  };

  const handleGetStarted = () => {
    router.push({ pathname: '/auth/login', params: { mode: 'signup' } });
  };

  return (
    <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom + Spacing.md }]}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Top Brand Hero */}
        <View style={styles.brandSection}>
          <View style={styles.logoContainer}>
            <View style={styles.logoBadge}>
              <SymbolView
                name={icon('shield.lefthalf.filled', 'shield', 'shield')}
                tintColor={AbhedyaColors.textOnDark}
                size={38}
              />
            </View>
            <View style={styles.emergencyDot} />
          </View>

          <Text style={styles.eyebrow}>PROJECT ABHEDYA · RESQTECH</Text>
          <Text style={styles.brandTitle}>Citizen Safety &{'\n'}Disaster Coordination</Text>
          <Text style={styles.brandSubtitle}>
            Official human safety platform connecting households, rescue teams, and relief shelters before and during emergencies.
          </Text>
        </View>

        {/* Core Capabilities Card */}
        <View style={styles.capabilitiesCard}>
          <FeatureItem
            iconName={icon('sos.circle.fill', 'emergency', 'emergency')}
            iconColor={AbhedyaColors.emergencyRed}
            title="Immediate SOS & Offline Queue"
            description="Send verified emergency assistance requests with location fallback even under degraded connectivity."
          />
          <View style={styles.featureDivider} />
          <FeatureItem
            iconName={icon('person.2.fill', 'group', 'group')}
            iconColor={AbhedyaColors.safeGreen}
            title="Central Person Registry & Family Status"
            description="Claim your pre-registered Panchayat household record or register your family to coordinate safety check-ins."
          />
          <View style={styles.featureDivider} />
          <FeatureItem
            iconName={icon('bell.badge.fill', 'notifications_active', 'notifications_active')}
            iconColor={AbhedyaColors.warningAmber}
            title="Zone-Targeted Hazard Bulletins"
            description="Receive early warnings, evacuation advisories, and live shelter capacity for your district."
          />
        </View>

        {/* Resume unfinished onboarding banner if applicable */}
        {user && pendingStep && pendingStep !== '/auth/welcome' ? (
          <View style={styles.resumeCard}>
            <View style={styles.resumeTextGroup}>
              <Text style={styles.resumeTitle}>Continue where you left off</Text>
              <Text style={styles.resumeBody}>
                Your mobile number ({user.phoneNumber}) is verified. Complete your registration to access the dashboard.
              </Text>
            </View>
            <PrimaryButton
              label={pendingStep === '/auth/profile-setup' ? 'Resume Profile Setup →' : 'Resume Household Setup →'}
              onPress={() => router.push(pendingStep)}
            />
          </View>
        ) : null}

        {/* Distinct Journey Selection Cards */}
        <View style={styles.journeysContainer}>
          {/* Journey 1: Existing Users — Log In */}
          <View style={styles.journeyCard}>
            <View style={styles.journeyHeader}>
              <View style={styles.journeyIconBox}>
                <SymbolView
                  name={icon('person.crop.circle.badge.checkmark', 'verified_user', 'verified_user')}
                  tintColor={AbhedyaColors.primaryNavy}
                  size={20}
                />
              </View>
              <View style={styles.journeyTextGroup}>
                <Text style={styles.journeyHeading}>Already registered?</Text>
                <Text style={styles.journeySubheading}>
                  Log in to access your account and restore your household profile.
                </Text>
              </View>
            </View>
            <PrimaryButton
              label="LOG IN"
              onPress={handleLogin}
              accessibilityLabel="Log in to existing account"
              style={styles.journeyBtn}
            />
          </View>

          {/* Journey 2: New Users — Get Started */}
          <View style={[styles.journeyCard, styles.journeyCardSecondary]}>
            <View style={styles.journeyHeader}>
              <View style={[styles.journeyIconBox, styles.journeyIconBoxAccent]}>
                <SymbolView
                  name={icon('person.badge.plus', 'person_add', 'person_add')}
                  tintColor={AbhedyaColors.primaryNavy}
                  size={20}
                />
              </View>
              <View style={styles.journeyTextGroup}>
                <Text style={styles.journeyHeading}>New to Abhedya?</Text>
                <Text style={styles.journeySubheading}>
                  Create your citizen profile or claim your pre-registered Panchayat household record.
                </Text>
              </View>
            </View>
            <SecondaryButton
              label="GET STARTED"
              onPress={handleGetStarted}
              accessibilityLabel="Get started to create or claim profile"
              style={styles.journeyBtn}
            />
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

function FeatureItem({
  iconName,
  iconColor,
  title,
  description,
}: {
  iconName: ReturnType<typeof icon>;
  iconColor: string;
  title: string;
  description: string;
}) {
  return (
    <View style={featureStyles.item}>
      <View style={[featureStyles.iconWrapper, { backgroundColor: `${iconColor}14` }]}>
        <SymbolView name={iconName} tintColor={iconColor} size={20} />
      </View>
      <View style={featureStyles.textWrapper}>
        <Text style={featureStyles.title}>{title}</Text>
        <Text style={featureStyles.description}>{description}</Text>
      </View>
    </View>
  );
}

const featureStyles = StyleSheet.create({
  item: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.md,
  },
  iconWrapper: {
    width: 40,
    height: 40,
    borderRadius: Radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  textWrapper: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textPrimary,
  },
  description: {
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
  root: {
    flex: 1,
    backgroundColor: AbhedyaColors.background,
  },
  scrollContent: {
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.lg,
    paddingBottom: Spacing.xl,
    gap: Spacing.lg,
  },
  brandSection: {
    alignItems: 'center',
    paddingTop: Spacing.xs,
  },
  logoContainer: {
    position: 'relative',
    marginBottom: Spacing.md,
  },
  logoBadge: {
    width: 72,
    height: 72,
    borderRadius: Radii.xl,
    backgroundColor: AbhedyaColors.primaryNavy,
    alignItems: 'center',
    justifyContent: 'center',
    ...Shadows.md,
  },
  emergencyDot: {
    position: 'absolute',
    top: -3,
    right: -3,
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: AbhedyaColors.emergencyRed,
    borderWidth: 2.5,
    borderColor: AbhedyaColors.background,
  },
  eyebrow: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.emergencyRed,
    letterSpacing: 1.2,
    marginBottom: Spacing.xs,
  },
  brandTitle: {
    fontSize: FontSize.xxl,
    fontWeight: FontWeight.extrabold,
    color: AbhedyaColors.textPrimary,
    textAlign: 'center',
    lineHeight: FontSize.xxl * 1.2,
  },
  brandSubtitle: {
    fontSize: FontSize.sm,
    color: AbhedyaColors.textSecondary,
    textAlign: 'center',
    lineHeight: FontSize.sm * 1.5,
    marginTop: Spacing.sm,
    maxWidth: 340,
  },
  capabilitiesCard: {
    backgroundColor: AbhedyaColors.surface,
    borderRadius: Radii.xl,
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
    padding: Spacing.base,
    gap: Spacing.md,
    ...Shadows.sm,
  },
  featureDivider: {
    height: 1,
    backgroundColor: AbhedyaColors.borderLight,
  },
  resumeCard: {
    backgroundColor: AbhedyaColors.infoBlueLight,
    borderRadius: Radii.xl,
    borderWidth: 1,
    borderColor: '#BAE6FD',
    padding: Spacing.base,
    gap: Spacing.md,
  },
  resumeTextGroup: {
    gap: Spacing.xs,
  },
  resumeTitle: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.infoBlue,
  },
  resumeBody: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textPrimary,
    lineHeight: FontSize.xs * 1.5,
  },
  journeysContainer: {
    gap: Spacing.md,
  },
  journeyCard: {
    backgroundColor: AbhedyaColors.surface,
    borderRadius: Radii.xl,
    borderWidth: 1.5,
    borderColor: AbhedyaColors.border,
    padding: Spacing.base,
    gap: Spacing.md,
    ...Shadows.sm,
  },
  journeyCardSecondary: {
    backgroundColor: AbhedyaColors.surface,
  },
  journeyHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.md,
  },
  journeyIconBox: {
    width: 40,
    height: 40,
    borderRadius: Radii.md,
    backgroundColor: AbhedyaColors.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  journeyIconBoxAccent: {
    backgroundColor: AbhedyaColors.infoBlueLight,
  },
  journeyTextGroup: {
    flex: 1,
    gap: 3,
  },
  journeyHeading: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textPrimary,
  },
  journeySubheading: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
    lineHeight: FontSize.xs * 1.5,
  },
  journeyBtn: {
    width: '100%',
  },
});
