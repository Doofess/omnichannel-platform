import type { MemberCoupleRequest } from '@omni/api-contract';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { invalidateBooking } from '../appointments/queries';
import { localDate } from '../appointments/time';
import { useSubmit } from '../appointments/useSubmit';
import { isApiProblem, useErrorText } from '../auth/errors';
import { useDateText } from '../calendar/dates';
import { pilotBranchId } from '../env';
import { useLocale } from '../i18n/LocaleProvider';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';
import { useTheme } from '../theme/ThemeProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { useFeedback } from '../ui/Feedback';
import { Sheet } from '../ui/Sheet';
import { Text } from '../ui/Text';

/** Refusals whose catalog text already suits a member. */
const MEMBER_READABLE = new Set(['COUPLE_REQUEST_CLOSED', 'COUPLE_REQUEST_ANSWERED']);
/** Statuses that are not about the request: sign-in, timeouts and rate limits keep their generic text. */
const GENERIC = new Set([401, 408, 429]);

const key = (branchId: string) => ['couple-requests', branchId] as const;

/** The link requests waiting for this member's answer (plan 21); the server lists only open, unexpired ones. */
export function useMyCoupleRequests(enabled: boolean) {
  const api = useApi();
  const branchId = pilotBranchId();
  return useQuery({
    queryKey: key(branchId),
    enabled,
    queryFn: () => api.myCoupleRequests(branchId),
  });
}

/** Every request at the top of the member Home, one card each. */
export function CoupleRequestCards() {
  const { role } = useActingRole();
  const requests = useMyCoupleRequests(role === 'member').data ?? [];
  return (
    <>
      {requests.map((r) => (
        <CoupleRequestCard key={r.id} request={r} />
      ))}
    </>
  );
}

/**
 * One request: confirm, or decline after a centred confirm window. An answer opens the confirmation window and
 * refetches; an error answer shows its catalog text in the card and leaves the card where it is until the next refresh.
 */
export function CoupleRequestCard({ request }: { request: MemberCoupleRequest }) {
  const api = useApi();
  const qc = useQueryClient();
  const { t } = useLocale();
  const { colors } = useTheme();
  const { success } = useFeedback();
  const errorText = useErrorText();
  const dates = useDateText();
  const branchId = pilotBranchId();
  const [declining, setDeclining] = useState(false);

  const refresh = () =>
    Promise.all([qc.invalidateQueries({ queryKey: key(branchId) }), invalidateBooking(qc)]);

  const confirm = useSubmit<null, { state: string }>((_b, m) => api.confirmCoupleRequest(branchId, request.id, m));
  const decline = useSubmit<null, unknown>((_b, m) => api.declineCoupleRequest(branchId, request.id, m));
  const error = confirm.error ?? decline.error;
  // A member is told what they can do about a refusal, not the staff wording of why (a trainer mismatch, an existing
  // partner). The closed and answered codes already read well for a member; a transient failure keeps the generic text.
  const errorMessage = (e: unknown): string =>
    isApiProblem(e) && e.status >= 400 && e.status < 500 && !MEMBER_READABLE.has(e.code) && !GENERIC.has(e.status)
      ? t('couple.card.contactReception')
      : errorText(e);
  const busy = confirm.pending || decline.pending;

  const onConfirm = async () => {
    decline.reset();
    const done = await confirm.submit(null);
    if (!done) return;
    success(
      done.state === 'linked'
        ? t('feedback.coupleLinked', { name: request.partner_name })
        : t('feedback.coupleConfirmed'),
      done.state === 'linked' ? [] : [t('feedback.coupleConfirmedLine', { name: request.partner_name })],
    );
    await refresh();
  };
  const onDecline = async () => {
    confirm.reset();
    const done = await decline.submit(null);
    setDeclining(false);
    if (!done) return;
    success(t('feedback.coupleDeclined'));
    await refresh();
  };

  return (
    <View
      testID={`couple-request-${request.id}`}
      style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}
    >
      <View style={[styles.bar, { backgroundColor: colors.accent }]} />
      <View style={styles.body}>
        <Text style={styles.strong} accessibilityRole="header">
          {t('couple.card.title')}
        </Text>
        <Text>{t('couple.card.body', { name: request.partner_name })}</Text>
        <Text variant="muted" testID={`couple-request-${request.id}-expires`}>
          {t('couple.card.expires', { date: dates.long(localDate(request.expires_at)) })}
        </Text>
        {error ? <Banner kind="error" message={errorMessage(error)} testID={`couple-request-${request.id}-error`} /> : null}
        <Button
          title={t('couple.card.confirm')}
          loading={confirm.pending}
          disabled={busy}
          onPress={() => void onConfirm()}
          testID={`couple-confirm-${request.id}`}
        />
        <Button
          title={t('couple.card.decline')}
          variant="secondary"
          disabled={busy}
          onPress={() => setDeclining(true)}
          testID={`couple-decline-${request.id}`}
        />
      </View>
      <Sheet
        visible={declining}
        onClose={() => setDeclining(false)}
        title={t('couple.decline.title')}
        testID="couple-decline-sheet"
        showClose={false}
      >
        <Text>{t('couple.decline.body', { name: request.partner_name })}</Text>
        <Button
          title={t('couple.decline.confirm')}
          variant="danger"
          loading={decline.pending}
          onPress={() => void onDecline()}
          testID="couple-decline-confirm"
        />
        <Button
          title={t('common.back')}
          variant="secondary"
          onPress={() => setDeclining(false)}
          testID="couple-decline-back"
        />
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', borderWidth: 1, borderRadius: 12, overflow: 'hidden' },
  bar: { width: 6 },
  body: { flex: 1, padding: 12, gap: 8 },
  strong: { fontWeight: '700' },
});
