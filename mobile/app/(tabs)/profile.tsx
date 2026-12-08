/**
 * Profile tab — account, household and the rescue QR code.
 *
 * The QR value is exactly `abhedya:person:<personId>` so shelter desks and rescue
 * teams can scan it to open the citizen's registry record. The raw registry ID is
 * never printed on screen; only the QR carries it. Nothing here writes registry
 * state: status shown is the live server status from CitizenProvider.
 */
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import QRCode from 'react-native-qrcode-svg';

import { AbhedyaColors } from '@/constants/Colors';
import { FontSize, FontWeight, MinTouchTarget, Radii, Shadows, Spacing } from '@/constants/Theme';
import { icon, type SymbolName } from '@/constants/Icons';
import { personStateBadge } from '@/constants/Status';
import { AppHeader } from '@/components/ui/AppHeader';
import { InfoCard } from '@/components/ui/InfoCard';
import { LocationSharingToggle } from '@/components/LocationSharingToggle';
import { PrimaryButton } from '@/components/ui/PrimaryButton';
import { ScreenContainer } from '@/components/ui/ScreenContainer';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useAuth } from '@/hooks/useAuth';
import { useCitizen } from '@/hooks/useCitizen';
import { formatPhone } from '@/utils/format';

function DetailRow({
  iconName,
  label,
  value,
  onPress,
}: {
  iconName: SymbolName;
  label: string;
  value: string;
  onPress?: () => void;
}) {
  const content = (
    <>
      <SymbolView name={iconName} tintColor={AbhedyaColors.primaryNavy} size={18} />
      <View style={rowStyles.textGroup}>
        <Text style={rowStyles.label}>{label}</Text>
        <Text style={rowStyles.value}>{value}</Text>
      </View>
      {onPress ? (
        <SymbolView
          name={icon('chevron.right', 'chevron_right', 'chevron_right')}
          tintColor={AbhedyaColors.textDisabled}
          size={14}
        />
      ) : null}
    </>
  );

  if (!onPress) {
    return <View style={rowStyles.row}>{content}</View>;
  }
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [rowStyles.row, pressed && rowStyles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      {content}
    </Pressable>
  );
}

export default function ProfileScreen() {
  const { user, signOut, isLoading } = useAuth();
  const { myPersonId, status, locationSharing } = useCitizen();
  const [confirmSignOut, setConfirmSignOut] = useState(false);

  const profileName = user?.profile?.fullName || status?.person?.fullName || 'Citizen';
  const profilePhone = user?.phoneNumber ? formatPhone(user.phoneNumber) : 'No phone registered';
  const person = status?.person ?? null;
  const badge = personStateBadge(person?.state);

  const members = status?.household ?? [];
  const memberCount = members.length || user?.household?.members.length || 0;

  const household = user?.household;
  const address = household?.addressLine1 || 'Registered address not available';
  const areaLine = [household?.city, household?.district, household?.state]
    .filter((part) => Boolean(part && part.trim()))
    .join(', ');
  const pin = household?.pinCode ? `PIN ${household.pinCode}` : '';

  const emergencyContact = user?.profile?.emergencyContact;
  const emergencyValue =
    emergencyContact?.name || emergencyContact?.phone
      ? [emergencyContact?.name, emergencyContact?.phone && formatPhone(emergencyContact.phone)]
          .filter(Boolean)
          .join(' · ')
      : 'Not set';

  const qrValue = myPersonId ? `abhedya:person:${myPersonId}` : null;

  async function handleSignOut() {
    await signOut();
    router.replace('/auth/welcome');
  }

  return (
    <View style={styles.root}>
      <AppHeader title="Profile" subtitle="Account, household and rescue code" withSafeArea />

      <ScreenContainer>
        {/* Identity */}
        <View style={styles.profileCard}>
          <View style={styles.avatar}>
            <Text style={styles.avatarLetter}>{profileName.charAt(0).toUpperCase()}</Text>
          </View>
          <View style={styles.profileInfo}>
            <Text style={styles.profileName}>{profileName}</Text>
            <Text style={styles.profilePhone}>{profilePhone}</Text>
            <View style={styles.badgeRow}>
              <StatusBadge variant={user ? 'safe' : 'unknown'} label="OTP verified account" />
              {person ? <StatusBadge variant={badge.variant} label={badge.label} /> : null}
            </View>
          </View>
        </View>

        {/* Rescue QR */}
        <SectionHeader title="Rescue QR code" />
        {qrValue ? (
          <View style={styles.qrCard}>
            <View style={styles.qrFrame}>
              <QRCode
                value={qrValue}
                size={188}
                color={AbhedyaColors.primaryNavy}
                backgroundColor={AbhedyaColors.surface}
                quietZone={8}
              />
            </View>
            <View style={styles.qrTextGroup}>
              <Text style={styles.qrTitle}>Show this to a rescue team or shelter desk</Text>
              <Text style={styles.qrBody}>
                Scanning the code opens your registry record so staff can check you in or confirm
                you are safe. It carries only your registry reference — no medical details or
                coordinates.
              </Text>
              <Text style={styles.qrHint}>
                Keep your screen bright. You can also read the code from another phone.
              </Text>
            </View>
          </View>
        ) : (
          <InfoCard
            title="No registry record linked"
            body="Your account is signed in, but it is not linked to a person in the registry yet. Complete household registration to receive a rescue QR code."
            badge={<StatusBadge variant="warning" label="Not linked" />}
          />
        )}

        {/* Location sharing */}
        <SectionHeader title="Location sharing" style={styles.sectionHeader} />
        <LocationSharingToggle />
        <Text style={styles.sectionNote}>
          {locationSharing.enabled
            ? 'Rescuers can see your recent position while the app is open. You can switch this off at any time.'
            : 'Off by default. Rescuers use your registered home address and any SOS position you send.'}
        </Text>

        {/* Household */}
        <SectionHeader title="Household" style={styles.sectionHeader} />
        <InfoCard
          title={address}
          body={[areaLine, pin].filter(Boolean).join(' · ') || 'Address details not recorded'}
          badge={
            <StatusBadge
              variant={memberCount > 0 ? 'info' : 'unknown'}
              label={`${memberCount} member${memberCount === 1 ? '' : 's'}`}
            />
          }
          footer={
            <View style={styles.householdFooter}>
              <Text style={styles.householdFooterText}>
                Every household member is a separate person in the registry. Their status is shown
                on the Family tab.
              </Text>
            </View>
          }
        />

        {/* Account details */}
        <SectionHeader title="Account details" style={styles.sectionHeader} />
        <View style={styles.settingsGroup}>
          <DetailRow
            iconName={icon('person.fill', 'person', 'person')}
            label="Personal details"
            value={`${profileName} · ${user?.profile?.preferredLanguage || 'English'}`}
            onPress={() => router.push('/auth/profile-setup')}
          />
          <DetailRow
            iconName={icon('phone.fill', 'phone', 'phone')}
            label="Verified phone"
            value={profilePhone}
          />
          <DetailRow
            iconName={icon('heart.fill', 'favorite', 'favorite')}
            label="Emergency contact"
            value={emergencyValue}
            onPress={() => router.push('/auth/profile-setup')}
          />
          <DetailRow
            iconName={icon('house.fill', 'home', 'home')}
            label="Household registry"
            value={
              user?.household?.isVerifiedByRescuers
                ? 'Verified by rescuers'
                : 'Self-reported · not yet verified by rescuers'
            }
            onPress={() => router.push('/auth/household-setup')}
          />
        </View>

        {/* Session */}
        <SectionHeader title="Session" style={styles.sectionHeader} />
        {confirmSignOut ? (
          <View style={styles.signOutConfirm}>
            <Text style={styles.signOutTitle}>Sign out of this device?</Text>
            <Text style={styles.signOutBody}>
              Any SOS or safe check-in still waiting on this phone will be deleted. They belong to
              this account and will not be sent after you sign out.
            </Text>
            <View style={styles.signOutRow}>
              <PrimaryButton
                label={isLoading ? 'Signing out…' : 'Sign out'}
                onPress={() => void handleSignOut()}
                disabled={isLoading}
                style={styles.signOutBtn}
              />
              <Pressable
                onPress={() => setConfirmSignOut(false)}
                disabled={isLoading}
                style={({ pressed }) => [styles.cancelBtn, pressed && styles.pressed]}
                accessibilityRole="button"
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <Pressable
            onPress={() => setConfirmSignOut(true)}
            style={({ pressed }) => [styles.signOutRowBtn, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel="Sign out"
          >
            <SymbolView
              name={icon('arrow.right.square.fill', 'logout', 'logout')}
              tintColor={AbhedyaColors.emergencyRed}
              size={18}
            />
            <Text style={styles.signOutRowText}>Sign out</Text>
          </Pressable>
        )}

        <View style={styles.privacyNote}>
          <SymbolView
            name={icon('lock.shield.fill', 'security', 'security')}
            tintColor={AbhedyaColors.textSecondary}
            size={16}
          />
          <Text style={styles.privacyText}>
            Your registry ID is only encoded inside the QR code. It is not printed on this screen,
            shared with relatives, or sent to anyone except when a rescue team scans the code.
          </Text>
        </View>
      </ScreenContainer>
    </View>
  );
}

const rowStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.base,
    backgroundColor: AbhedyaColors.surface,
    borderBottomWidth: 1,
    borderBottomColor: AbhedyaColors.borderLight,
    minHeight: MinTouchTarget + 8,
  },
  pressed: { backgroundColor: AbhedyaColors.surfaceElevated },
  textGroup: { flex: 1, gap: 1 },
  label: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.medium,
    color: AbhedyaColors.textPrimary,
  },
  value: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
    lineHeight: FontSize.xs * 1.45,
  },
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: AbhedyaColors.primaryNavy,
  },
  profileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: AbhedyaColors.surface,
    borderRadius: Radii.lg,
    padding: Spacing.base,
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
    marginBottom: Spacing.xl,
    gap: Spacing.base,
    ...Shadows.sm,
  },
  avatar: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: AbhedyaColors.primaryNavy,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarLetter: {
    fontSize: FontSize.xl,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textOnDark,
  },
  profileInfo: { flex: 1, gap: 2 },
  profileName: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textPrimary,
  },
  profilePhone: {
    fontSize: FontSize.sm,
    color: AbhedyaColors.textSecondary,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.xs,
    marginTop: Spacing.xs,
  },

  sectionHeader: {
    marginTop: Spacing.xl,
  },
  sectionNote: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
    lineHeight: FontSize.xs * 1.5,
    marginTop: Spacing.xs,
  },

  qrCard: {
    backgroundColor: AbhedyaColors.surface,
    borderRadius: Radii.lg,
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
    padding: Spacing.base,
    alignItems: 'center',
    gap: Spacing.base,
    ...Shadows.sm,
  },
  qrFrame: {
    backgroundColor: AbhedyaColors.surface,
    borderRadius: Radii.md,
    padding: Spacing.sm,
    borderWidth: 1,
    borderColor: AbhedyaColors.borderLight,
  },
  qrTextGroup: { gap: Spacing.xs },
  qrTitle: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textPrimary,
    textAlign: 'center',
  },
  qrBody: {
    fontSize: FontSize.sm,
    color: AbhedyaColors.textSecondary,
    textAlign: 'center',
    lineHeight: FontSize.sm * 1.5,
  },
  qrHint: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textDisabled,
    textAlign: 'center',
    lineHeight: FontSize.xs * 1.45,
  },

  householdFooter: {},
  householdFooterText: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
    lineHeight: FontSize.xs * 1.5,
  },

  settingsGroup: {
    backgroundColor: AbhedyaColors.surface,
    borderRadius: Radii.lg,
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
    overflow: 'hidden',
    ...Shadows.sm,
  },

  signOutRowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    backgroundColor: AbhedyaColors.surface,
    borderRadius: Radii.lg,
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.base,
    minHeight: MinTouchTarget,
  },
  signOutRowText: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.emergencyRed,
  },
  signOutConfirm: {
    backgroundColor: AbhedyaColors.surface,
    borderRadius: Radii.lg,
    borderWidth: 1,
    borderColor: '#FECACA',
    padding: Spacing.base,
    gap: Spacing.sm,
  },
  signOutTitle: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.emergencyRed,
  },
  signOutBody: {
    fontSize: FontSize.sm,
    color: AbhedyaColors.textSecondary,
    lineHeight: FontSize.sm * 1.5,
  },
  signOutRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    marginTop: Spacing.xs,
  },
  signOutBtn: {
    flex: 1,
    backgroundColor: AbhedyaColors.emergencyRed,
  },
  cancelBtn: {
    flex: 1,
    minHeight: MinTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Radii.lg,
    borderWidth: 1.5,
    borderColor: AbhedyaColors.border,
  },
  cancelBtnText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.textSecondary,
  },
  pressed: { opacity: 0.85 },

  privacyNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
    backgroundColor: AbhedyaColors.surfaceElevated,
    borderRadius: Radii.md,
    padding: Spacing.base,
    marginTop: Spacing.xl,
  },
  privacyText: {
    flex: 1,
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
    lineHeight: FontSize.xs * 1.55,
  },
});
