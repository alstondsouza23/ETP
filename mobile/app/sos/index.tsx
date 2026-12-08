/**
 * SOS Screen — Abhedya Citizen App
 *
 * Presents a three-step flow:
 *   1. Describe the emergency (need, urgency, people, optional message)
 *   2. Confirm before anything leaves the phone
 *   3. Delivery result (sent / queued offline / rejected)
 *
 * Delivery goes through CitizenProvider.submitSos → POST /api/sos. Every attempt
 * reuses the same device-generated clientUuid, so retries and the offline queue can
 * never create duplicate reports. If the phone is offline the report is stored on
 * the device and sent automatically when connectivity returns.
 *
 * GPS is optional: when the location permission is unavailable the backend falls
 * back to the last known ping or the registered address, and the UI says so.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Redirect, router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AbhedyaColors } from '@/constants/Colors';
import { FontSize, FontWeight, MinTouchTarget, Radii, Shadows, Spacing } from '@/constants/Theme';
import { icon } from '@/constants/Icons';
import { NEED_OPTIONS, needLabel } from '@/constants/Status';
import { Banner } from '@/components/ui/Banner';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useAuth } from '@/hooks/useAuth';
import { useCitizen } from '@/hooks/useCitizen';
import { registrationRedirect } from '@/hooks/useRegistrationGate';
import { getCurrentLocation } from '@/services/location';
import type { SosOutcome } from '@/services/citizenContext';
import { timeAgo } from '@/utils/format';
import { newClientUuid } from '@/utils/uuid';
import type { LatLng, NeedCode } from '@/types/citizen';

type Phase = 'form' | 'confirm' | 'sending' | 'result';

type LocationState =
  | { status: 'locating' }
  | { status: 'found'; loc: LatLng }
  | { status: 'unavailable' };

const URGENCY_OPTIONS = [
  { value: 1, label: 'Can wait' },
  { value: 2, label: 'Soon' },
  { value: 3, label: 'Urgent' },
  { value: 4, label: 'Very urgent' },
  { value: 5, label: 'Life-threatening' },
] as const;

function urgencyLabel(value: number): string {
  return URGENCY_OPTIONS.find((u) => u.value === value)?.label ?? `Urgency ${value}`;
}

export default function SOSScreen() {
  const insets = useSafeAreaInsets();
  const { user, isRestoringSession } = useAuth();
  const { submitSos, status, isOnline, queue } = useCitizen();
  const redirect = registrationRedirect(user);

  const [phase, setPhase] = useState<Phase>('form');
  const [needCode, setNeedCode] = useState<NeedCode | null>(null);
  const [urgency, setUrgency] = useState(3);
  const [peopleCount, setPeopleCount] = useState(1);
  const [message, setMessage] = useState('');
  const [location, setLocation] = useState<LocationState>({ status: 'locating' });
  const [formError, setFormError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<SosOutcome | null>(null);

  // One identifier per SOS attempt: retries must be idempotent replays.
  const clientUuid = useRef(newClientUuid());
  const clientCreatedAt = useRef(new Date().toISOString());
  const mounted = useRef(true);

  const locate = useCallback(async () => {
    setLocation({ status: 'locating' });
    const loc = await getCurrentLocation({ request: true, timeoutMs: 8000 });
    if (!mounted.current) return;
    setLocation(loc ? { status: 'found', loc } : { status: 'unavailable' });
  }, []);

  useEffect(() => {
    if (isRestoringSession || redirect) return;
    mounted.current = true;
    void locate();
    return () => {
      mounted.current = false;
    };
  }, [locate, isRestoringSession, redirect]);

  const resetForNewReport = useCallback(() => {
    clientUuid.current = newClientUuid();
    clientCreatedAt.current = new Date().toISOString();
    setOutcome(null);
    setFormError(null);
    setPhase('form');
  }, []);

  if (isRestoringSession) {
    return (
      <View style={[styles.root, { alignItems: 'center', justifyContent: 'center' }]}>
        <ActivityIndicator color={AbhedyaColors.primaryNavy} size="large" />
      </View>
    );
  }

  if (redirect) {
    return <Redirect href={redirect} />;
  }

  function handleReviewPress() {
    if (!needCode) {
      setFormError('Choose what kind of help you need before sending an SOS.');
      return;
    }
    setFormError(null);
    setPhase('confirm');
  }

  async function handleConfirm() {
    if (!needCode) return;
    setPhase('sending');
    setFormError(null);
    const result = await submitSos({
      clientUuid: clientUuid.current,
      clientCreatedAt: clientCreatedAt.current,
      needCode,
      urgency,
      peopleCount,
      message: message.trim() || undefined,
      location: location.status === 'found' ? location.loc : null,
    });
    if (!mounted.current) return;
    setOutcome(result);
    setPhase('result');
    if (result.kind === 'sent') {
      // A later SOS is a new report with a new id.
      clientUuid.current = newClientUuid();
      clientCreatedAt.current = new Date().toISOString();
    }
  }

  function handleDismiss() {
    if (phase === 'sending') return;
    router.back();
  }

  return (
    <View style={styles.root}>
      <View style={[styles.topBar, { paddingTop: insets.top + Spacing.md }]}>
        <Pressable
          onPress={handleDismiss}
          disabled={phase === 'sending'}
          style={({ pressed }) => [styles.closeBtn, pressed && styles.closeBtnPressed]}
          accessibilityLabel="Close SOS screen"
          accessibilityRole="button"
        >
          <SymbolView
            name={icon('xmark', 'close', 'close')}
            tintColor={AbhedyaColors.textPrimary}
            size={18}
          />
        </Pressable>
        <Text style={styles.screenTitle}>Emergency SOS</Text>
        <View style={styles.closeBtnPlaceholder} />
      </View>

      {phase === 'result' && outcome ? (
        <ResultView
          outcome={outcome}
          onDone={handleDismiss}
          onRetry={() => void handleConfirm()}
          onEdit={resetForNewReport}
        />
      ) : phase === 'confirm' || phase === 'sending' ? (
        <ConfirmView
          needCode={needCode}
          urgency={urgency}
          peopleCount={peopleCount}
          message={message}
          location={location}
          sending={phase === 'sending'}
          onConfirm={() => void handleConfirm()}
          onCancel={() => setPhase('form')}
        />
      ) : (
        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + Spacing.xxxl }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.warningBanner}>
            <SymbolView
              name={icon('exclamationmark.triangle.fill', 'warning', 'warning')}
              tintColor={AbhedyaColors.warningAmber}
              size={18}
            />
            <Text style={styles.warningText}>
              Use SOS only in a genuine emergency. False alerts may delay real rescues.
            </Text>
          </View>

          {!isOnline ? (
            <Banner
              variant="warning"
              title="You are offline"
              message="Your SOS will be saved on this phone and sent automatically as soon as you reconnect. The report keeps the same reference, so it cannot be duplicated."
              style={styles.banner}
            />
          ) : null}

          {queue.filter((q) => q.kind === 'SOS').length > 0 ? (
            <Banner
              variant="info"
              title="An earlier SOS is still waiting to send"
              message="It will retry automatically. Sending this one will create a separate report."
              style={styles.banner}
            />
          ) : null}

          {status?.openSos?.length ? (
            <Banner
              variant="danger"
              title="You already have an open SOS"
              message={`${needLabel(status.openSos[0].needCode)} · sent ${timeAgo(
                status.openSos[0].createdAt
              )}. Sending again adds to the same incident; rescuers can see both.`}
              style={styles.banner}
            />
          ) : null}

          {formError ? (
            <Banner
              variant="danger"
              message={formError}
              onDismiss={() => setFormError(null)}
              style={styles.banner}
            />
          ) : null}

          <SectionHeader title="What kind of help do you need?" />
          <View style={styles.typeGrid}>
            {NEED_OPTIONS.map((option) => {
              const selected = needCode === option.code;
              return (
                <Pressable
                  key={option.code}
                  onPress={() => {
                    setNeedCode(option.code);
                    setFormError(null);
                  }}
                  style={({ pressed }) => [
                    styles.typeChip,
                    selected && styles.typeChipSelected,
                    pressed && styles.typeChipPressed,
                  ]}
                  accessibilityRole="radio"
                  accessibilityLabel={`${option.label}. ${option.hint}`}
                  accessibilityState={{ selected }}
                >
                  <SymbolView
                    name={option.icon}
                    tintColor={selected ? AbhedyaColors.textOnDark : AbhedyaColors.primaryNavy}
                    size={20}
                  />
                  <View style={styles.typeText}>
                    <Text style={[styles.typeLabel, selected && styles.typeLabelSelected]}>
                      {option.label}
                    </Text>
                    <Text style={[styles.typeHint, selected && styles.typeHintSelected]}>
                      {option.hint}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>

          <SectionHeader title="How urgent is it?" />
          <View style={styles.urgencyRow}>
            {URGENCY_OPTIONS.map((option) => {
              const selected = urgency === option.value;
              return (
                <Pressable
                  key={option.value}
                  onPress={() => setUrgency(option.value)}
                  style={({ pressed }) => [
                    styles.urgencyPill,
                    selected && styles.urgencyPillSelected,
                    pressed && styles.typeChipPressed,
                  ]}
                  accessibilityRole="radio"
                  accessibilityLabel={`Urgency ${option.value} of 5: ${option.label}`}
                  accessibilityState={{ selected }}
                >
                  <Text style={[styles.urgencyNumber, selected && styles.urgencyTextSelected]}>
                    {option.value}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={styles.urgencyCaption}>
            {urgency}/5 · {urgencyLabel(urgency)}
          </Text>

          <SectionHeader title="How many people need help?" />
          <View style={styles.stepper}>
            <Pressable
              onPress={() => setPeopleCount((n) => Math.max(1, n - 1))}
              disabled={peopleCount <= 1}
              style={({ pressed }) => [
                styles.stepperBtn,
                peopleCount <= 1 && styles.stepperBtnDisabled,
                pressed && styles.typeChipPressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="One fewer person"
            >
              <Text style={styles.stepperSymbol}>−</Text>
            </Pressable>
            <View style={styles.stepperValue}>
              <Text style={styles.stepperNumber}>{peopleCount}</Text>
              <Text style={styles.stepperUnit}>{peopleCount === 1 ? 'person' : 'people'}</Text>
            </View>
            <Pressable
              onPress={() => setPeopleCount((n) => Math.min(50, n + 1))}
              disabled={peopleCount >= 50}
              style={({ pressed }) => [
                styles.stepperBtn,
                peopleCount >= 50 && styles.stepperBtnDisabled,
                pressed && styles.typeChipPressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="One more person"
            >
              <Text style={styles.stepperSymbol}>+</Text>
            </Pressable>
          </View>

          <SectionHeader title="Anything rescuers should know? (optional)" />
          <TextInput
            value={message}
            onChangeText={setMessage}
            placeholder="For example: two children with us, water at the first floor, someone uses a wheelchair"
            placeholderTextColor={AbhedyaColors.textDisabled}
            multiline
            maxLength={500}
            style={styles.messageInput}
            textAlignVertical="top"
            accessibilityLabel="Message for rescuers"
          />
          <Text style={styles.charCount}>{message.length}/500</Text>

          <SectionHeader title="Location" />
          <View style={styles.locationCard}>
            <SymbolView
              name={icon('location.fill', 'location_on', 'location_on')}
              tintColor={
                location.status === 'found' ? AbhedyaColors.safeGreen : AbhedyaColors.textSecondary
              }
              size={18}
            />
            <View style={styles.locationTextGroup}>
              <Text style={styles.locationTitle}>
                {location.status === 'locating'
                  ? 'Getting your GPS position…'
                  : location.status === 'found'
                    ? 'GPS position attached'
                    : 'GPS position unavailable'}
              </Text>
              <Text style={styles.locationBody}>
                {location.status === 'found'
                  ? location.loc.accuracy != null
                    ? `Accuracy about ${Math.round(location.loc.accuracy)} m. Sent only with this SOS.`
                    : 'Sent only with this SOS.'
                  : location.status === 'locating'
                    ? 'This can take a few seconds.'
                    : 'The control room will use your last known position or your registered address instead.'}
              </Text>
            </View>
            {location.status === 'locating' ? (
              <ActivityIndicator color={AbhedyaColors.primaryNavy} />
            ) : (
              <Pressable
                onPress={() => void locate()}
                style={({ pressed }) => [styles.retryLocation, pressed && styles.typeChipPressed]}
                accessibilityRole="button"
                accessibilityLabel="Try to get GPS position again"
              >
                <Text style={styles.retryLocationText}>Update</Text>
              </Pressable>
            )}
          </View>

          <Pressable
            onPress={handleReviewPress}
            style={({ pressed }) => [styles.reviewBtn, pressed && styles.reviewBtnPressed]}
            accessibilityRole="button"
            accessibilityLabel="Review SOS before sending"
          >
            <Text style={styles.reviewBtnText}>REVIEW SOS</Text>
            <Text style={styles.reviewBtnSub}>
              {needCode ? `${needLabel(needCode)} · urgency ${urgency}/5` : 'Select what kind of help you need'}
            </Text>
          </Pressable>

          <Text style={styles.phaseNotice}>
            Nothing is sent until you confirm on the next screen. If you have a real emergency and
            cannot use this app, call <Text style={styles.emergencyNumber}>112</Text>.
          </Text>
        </ScrollView>
      )}
    </View>
  );
}

// ─── Confirm ──────────────────────────────────────────────────────────────────

function ConfirmView({
  needCode,
  urgency,
  peopleCount,
  message,
  location,
  sending,
  onConfirm,
  onCancel,
}: {
  needCode: NeedCode | null;
  urgency: number;
  peopleCount: number;
  message: string;
  location: LocationState;
  sending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <ScrollView contentContainerStyle={styles.centeredView} showsVerticalScrollIndicator={false}>
      <View style={styles.confirmCard}>
        <SymbolView
          name={icon('exclamationmark.triangle.fill', 'warning', 'warning')}
          tintColor={AbhedyaColors.emergencyRed}
          size={40}
        />
        <Text style={styles.confirmTitle}>Send SOS now?</Text>
        <Text style={styles.confirmBody}>
          The control room will receive this report and your household may be marked as needing
          help.
        </Text>

        <View style={styles.summary}>
          <SummaryRow label="Help needed" value={needLabel(needCode)} />
          <SummaryRow label="Urgency" value={`${urgency}/5 · ${urgencyLabel(urgency)}`} />
          <SummaryRow label="People" value={`${peopleCount}`} />
          <SummaryRow
            label="Location"
            value={
              location.status === 'found'
                ? 'GPS attached'
                : location.status === 'locating'
                  ? 'Still locating — will send without GPS'
                  : 'No GPS — last known position or address will be used'
            }
          />
          {message.trim() ? <SummaryRow label="Message" value={message.trim()} /> : null}
        </View>

        <View style={styles.confirmDisclaimerBox}>
          <Text style={styles.confirmDisclaimer}>
            Sending an SOS is a real request for rescue. Only continue if you need help.
          </Text>
        </View>

        <Pressable
          onPress={onConfirm}
          disabled={sending}
          style={({ pressed }) => [
            styles.confirmBtn,
            sending && styles.confirmBtnBusy,
            pressed && { opacity: 0.85 },
          ]}
          accessibilityRole="button"
          accessibilityLabel="Confirm and send SOS"
          accessibilityState={{ disabled: sending, busy: sending }}
        >
          {sending ? (
            <View style={styles.sendingRow}>
              <ActivityIndicator color={AbhedyaColors.textOnRed} />
              <Text style={styles.confirmBtnText}>SENDING…</Text>
            </View>
          ) : (
            <Text style={styles.confirmBtnText}>CONFIRM AND SEND</Text>
          )}
        </Pressable>

        <Pressable
          onPress={onCancel}
          disabled={sending}
          style={({ pressed }) => [
            styles.cancelBtn,
            sending && styles.cancelBtnDisabled,
            pressed && { opacity: 0.75 },
          ]}
          accessibilityRole="button"
          accessibilityLabel="Go back and edit the SOS"
        >
          <Text style={styles.cancelBtnText}>Go back and edit</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

// ─── Result ───────────────────────────────────────────────────────────────────

function ResultView({
  outcome,
  onDone,
  onRetry,
  onEdit,
}: {
  outcome: SosOutcome;
  onDone: () => void;
  onRetry: () => void;
  onEdit: () => void;
}) {
  const sent = outcome.kind === 'sent' ? outcome.response : null;
  const merged = Boolean(sent?.merged);
  const replay = Boolean(sent?.replay);
  const statusLine = sent
    ? merged
      ? 'Added to an existing report for your area'
      : replay
        ? 'Already received by the control room'
        : 'Delivered to the control room'
    : outcome.kind === 'queued'
      ? 'Saved on this phone — not delivered yet'
      : 'Not sent';

  return (
    <ScrollView contentContainerStyle={styles.centeredView} showsVerticalScrollIndicator={false}>
      <View style={styles.submittedCard}>
        <SymbolView
          name={
            outcome.kind === 'error'
              ? icon('exclamationmark.triangle.fill', 'warning', 'warning')
              : outcome.kind === 'queued'
                ? icon('tray.and.arrow.up.fill', 'outbox', 'outbox')
                : icon('checkmark.circle.fill', 'check_circle', 'check_circle')
          }
          tintColor={
            outcome.kind === 'error'
              ? AbhedyaColors.emergencyRed
              : outcome.kind === 'queued'
                ? AbhedyaColors.warningAmber
                : AbhedyaColors.safeGreen
          }
          size={52}
        />
        <Text style={styles.submittedTitle}>
          {outcome.kind === 'sent'
            ? merged
              ? 'SOS received'
              : replay
                ? 'SOS already received'
                : 'SOS sent'
            : outcome.kind === 'queued'
              ? 'SOS saved for sending'
              : 'SOS not sent'}
        </Text>

        <StatusBadge
          variant={outcome.kind === 'sent' ? 'safe' : outcome.kind === 'queued' ? 'warning' : 'danger'}
          label={statusLine}
        />

        {outcome.kind === 'sent' ? (
          <View style={styles.resultDetails}>
            <SummaryRow
              label="Reference"
              value={sent!.sos.id.slice(0, 8).toUpperCase()}
            />
            <SummaryRow label="Help needed" value={needLabel(sent!.sos.needCode)} />
            <SummaryRow
              label="Position"
              value={
                sent!.sos.locationConfidence === 'LIVE'
                  ? 'Live GPS'
                  : sent!.sos.locationConfidence === 'STALE'
                    ? 'Last known GPS'
                    : sent!.sos.locationConfidence === 'ADDRESS'
                      ? 'Registered address'
                      : 'Not recorded'
              }
            />
            {sent!.sos.status === 'ASSIGNED' ? (
              <SummaryRow label="Rescue" value="A team has been assigned" />
            ) : sent!.sos.status === 'OPEN' ? (
              <SummaryRow label="Rescue" value="Waiting for a team to be assigned" />
            ) : null}
          </View>
        ) : null}

        <Text style={styles.submittedBody}>
          {outcome.kind === 'sent'
            ? 'Keep this phone on and stay where you are if it is safe. Your screen will update when a rescue team is assigned. You can check progress on the Home screen.'
            : outcome.kind === 'queued'
              ? 'The report is stored safely on this phone with a fixed reference and will be sent automatically as soon as you are back online. Do not send it again — duplicates are merged automatically.'
              : outcome.message}
        </Text>

        {outcome.kind === 'queued' ? (
          <Banner
            variant="warning"
            message="If your situation becomes worse and you can reach a phone signal, call 112 directly."
            style={styles.resultBanner}
          />
        ) : null}

        {outcome.kind === 'error' ? (
          <Pressable
            onPress={onRetry}
            style={({ pressed }) => [styles.confirmBtn, pressed && { opacity: 0.85 }]}
            accessibilityRole="button"
            accessibilityLabel="Try sending the SOS again"
          >
            <Text style={styles.confirmBtnText}>TRY AGAIN</Text>
          </Pressable>
        ) : null}

        <Pressable
          onPress={outcome.kind === 'error' ? onEdit : onDone}
          style={({ pressed }) => [styles.confirmBtn, pressed && { opacity: 0.85 }]}
          accessibilityRole="button"
          accessibilityLabel={outcome.kind === 'error' ? 'Edit the SOS request' : 'Return to the app'}
        >
          <Text style={styles.confirmBtnText}>
            {outcome.kind === 'error' ? 'EDIT REQUEST' : 'DONE'}
          </Text>
        </Pressable>

        <Text style={styles.submittedDisclaimer}>
          Real emergency? Call <Text style={styles.emergencyNumber}>112</Text> immediately.
        </Text>
      </View>
    </ScrollView>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.summaryRow}>
      <Text style={styles.summaryLabel}>{label}</Text>
      <Text style={styles.summaryValue}>{value}</Text>
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: AbhedyaColors.background,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.xl,
    paddingBottom: Spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: AbhedyaColors.border,
    backgroundColor: AbhedyaColors.surface,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: AbhedyaColors.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnPressed: { opacity: 0.7 },
  closeBtnPlaceholder: { width: 36 },
  screenTitle: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textPrimary,
  },

  scroll: {
    padding: Spacing.xl,
  },
  banner: {
    marginBottom: Spacing.md,
  },

  warningBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
    backgroundColor: AbhedyaColors.warningAmberLight,
    borderRadius: Radii.md,
    padding: Spacing.base,
    marginBottom: Spacing.lg,
    borderWidth: 1,
    borderColor: AbhedyaColors.warningAmber,
  },
  warningText: {
    flex: 1,
    fontSize: FontSize.sm,
    color: '#92400E',
    fontWeight: FontWeight.medium,
    lineHeight: FontSize.sm * 1.55,
  },

  typeGrid: {
    gap: Spacing.sm,
    marginBottom: Spacing.xl,
  },
  typeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    backgroundColor: AbhedyaColors.surface,
    borderRadius: Radii.lg,
    borderWidth: 1.5,
    borderColor: AbhedyaColors.border,
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.base,
    minHeight: MinTouchTarget,
    ...Shadows.sm,
  },
  typeChipSelected: {
    backgroundColor: AbhedyaColors.primaryNavy,
    borderColor: AbhedyaColors.primaryNavy,
  },
  typeChipPressed: { opacity: 0.85 },
  typeText: { flex: 1, gap: 2 },
  typeLabel: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.textPrimary,
  },
  typeLabelSelected: {
    color: AbhedyaColors.textOnDark,
  },
  typeHint: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
    lineHeight: FontSize.xs * 1.4,
  },
  typeHintSelected: {
    color: 'rgba(255,255,255,0.78)',
  },

  urgencyRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
    marginBottom: Spacing.xs,
  },
  urgencyPill: {
    flex: 1,
    height: MinTouchTarget,
    borderRadius: Radii.md,
    borderWidth: 1.5,
    borderColor: AbhedyaColors.border,
    backgroundColor: AbhedyaColors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  urgencyPillSelected: {
    backgroundColor: AbhedyaColors.emergencyRed,
    borderColor: AbhedyaColors.emergencyRed,
  },
  urgencyNumber: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.textPrimary,
  },
  urgencyTextSelected: { color: AbhedyaColors.textOnRed },
  urgencyCaption: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
    marginBottom: Spacing.xl,
  },

  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    marginBottom: Spacing.xl,
  },
  stepperBtn: {
    width: MinTouchTarget,
    height: MinTouchTarget,
    borderRadius: Radii.md,
    borderWidth: 1.5,
    borderColor: AbhedyaColors.border,
    backgroundColor: AbhedyaColors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperBtnDisabled: { opacity: 0.4 },
  stepperSymbol: {
    fontSize: FontSize.xl,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.primaryNavy,
    lineHeight: FontSize.xl * 1.1,
  },
  stepperValue: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 0,
  },
  stepperNumber: {
    fontSize: FontSize.xl,
    fontWeight: FontWeight.extrabold,
    color: AbhedyaColors.textPrimary,
  },
  stepperUnit: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textSecondary,
  },

  messageInput: {
    minHeight: 96,
    borderRadius: Radii.lg,
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
    backgroundColor: AbhedyaColors.surface,
    padding: Spacing.md,
    fontSize: FontSize.base,
    color: AbhedyaColors.textPrimary,
    lineHeight: FontSize.base * 1.5,
  },
  charCount: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textDisabled,
    textAlign: 'right',
    marginTop: Spacing.xs,
    marginBottom: Spacing.xl,
  },

  locationCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    backgroundColor: AbhedyaColors.surface,
    borderRadius: Radii.lg,
    borderWidth: 1,
    borderColor: AbhedyaColors.border,
    padding: Spacing.md,
    marginBottom: Spacing.xl,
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
  retryLocation: {
    paddingHorizontal: Spacing.sm,
    paddingVertical: Spacing.xs,
    minHeight: 32,
    justifyContent: 'center',
  },
  retryLocationText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: AbhedyaColors.primaryNavy,
  },

  reviewBtn: {
    backgroundColor: AbhedyaColors.emergencyRed,
    borderRadius: Radii.xl,
    paddingVertical: Spacing.lg,
    paddingHorizontal: Spacing.xxl,
    minHeight: 64,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xs,
    ...Shadows.lg,
  },
  reviewBtnPressed: { opacity: 0.88 },
  reviewBtnText: {
    color: AbhedyaColors.textOnRed,
    fontSize: FontSize.lg,
    fontWeight: FontWeight.extrabold,
    letterSpacing: 1,
  },
  reviewBtnSub: {
    color: 'rgba(255,255,255,0.8)',
    fontSize: FontSize.xs,
    fontWeight: FontWeight.medium,
  },
  phaseNotice: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textDisabled,
    textAlign: 'center',
    lineHeight: FontSize.xs * 1.6,
    marginTop: Spacing.lg,
  },
  emergencyNumber: {
    color: AbhedyaColors.emergencyRed,
    fontWeight: FontWeight.bold,
  },

  centeredView: {
    flexGrow: 1,
    padding: Spacing.xl,
    justifyContent: 'center',
  },
  confirmCard: {
    backgroundColor: AbhedyaColors.surface,
    borderRadius: Radii.xl,
    padding: Spacing.xxl,
    alignItems: 'center',
    gap: Spacing.md,
    ...Shadows.lg,
  },
  confirmTitle: {
    fontSize: FontSize.xl,
    fontWeight: FontWeight.extrabold,
    color: AbhedyaColors.emergencyRed,
  },
  confirmBody: {
    fontSize: FontSize.sm,
    color: AbhedyaColors.textSecondary,
    textAlign: 'center',
    lineHeight: FontSize.sm * 1.5,
  },
  summary: {
    width: '100%',
    borderRadius: Radii.lg,
    backgroundColor: AbhedyaColors.surfaceElevated,
    padding: Spacing.md,
    gap: Spacing.sm,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.md,
  },
  summaryLabel: {
    width: 86,
    fontSize: FontSize.xs,
    fontWeight: FontWeight.semibold,
    color: AbhedyaColors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    paddingTop: 1,
  },
  summaryValue: {
    flex: 1,
    fontSize: FontSize.sm,
    fontWeight: FontWeight.medium,
    color: AbhedyaColors.textPrimary,
    lineHeight: FontSize.sm * 1.45,
  },
  confirmDisclaimerBox: {
    width: '100%',
    borderRadius: Radii.md,
    backgroundColor: AbhedyaColors.emergencyRedLight,
    padding: Spacing.md,
  },
  confirmDisclaimer: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.emergencyRed,
    textAlign: 'center',
    lineHeight: FontSize.xs * 1.6,
    fontWeight: FontWeight.medium,
  },
  confirmBtn: {
    width: '100%',
    backgroundColor: AbhedyaColors.emergencyRed,
    borderRadius: Radii.lg,
    paddingVertical: Spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: Spacing.sm,
    minHeight: 52,
    ...Shadows.md,
  },
  confirmBtnBusy: { opacity: 0.8 },
  sendingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  confirmBtnText: {
    color: AbhedyaColors.textOnRed,
    fontSize: FontSize.base,
    fontWeight: FontWeight.bold,
    letterSpacing: 0.6,
  },
  cancelBtn: {
    width: '100%',
    paddingVertical: Spacing.md,
    alignItems: 'center',
  },
  cancelBtnDisabled: { opacity: 0.5 },
  cancelBtnText: {
    color: AbhedyaColors.textSecondary,
    fontSize: FontSize.base,
    fontWeight: FontWeight.medium,
  },

  submittedCard: {
    backgroundColor: AbhedyaColors.surface,
    borderRadius: Radii.xl,
    padding: Spacing.xxl,
    alignItems: 'center',
    gap: Spacing.md,
    ...Shadows.lg,
  },
  submittedTitle: {
    fontSize: FontSize.xl,
    fontWeight: FontWeight.extrabold,
    color: AbhedyaColors.textPrimary,
    textAlign: 'center',
  },
  resultDetails: {
    width: '100%',
    borderRadius: Radii.lg,
    backgroundColor: AbhedyaColors.surfaceElevated,
    padding: Spacing.md,
    gap: Spacing.sm,
  },
  resultBanner: { width: '100%' },
  submittedBody: {
    fontSize: FontSize.sm,
    color: AbhedyaColors.textSecondary,
    textAlign: 'center',
    lineHeight: FontSize.sm * 1.55,
  },
  submittedDisclaimer: {
    fontSize: FontSize.xs,
    color: AbhedyaColors.textDisabled,
    textAlign: 'center',
    lineHeight: FontSize.xs * 1.6,
    paddingHorizontal: Spacing.sm,
  },
});
