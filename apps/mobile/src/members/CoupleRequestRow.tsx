import type { DeskAnswerCoupleRequestBody, Member, WithdrawCoupleRequestBody } from '@omni/api-contract';
import { useQueryClient } from '@tanstack/react-query';
import { StyleSheet, View } from 'react-native';
import { useSubmit } from '../appointments/useSubmit';
import { localDate } from '../appointments/time';
import { useErrorText } from '../auth/errors';
import { useDateText } from '../calendar/dates';
import { pilotBranchId } from '../env';
import { useLocale } from '../i18n/LocaleProvider';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { useFeedback } from '../ui/Feedback';
import { Text } from '../ui/Text';
import { invalidateMembers } from './queries';

type Request = NonNullable<Member['open_couple_request']>;

/**
 * The partner row while a link request is open (plan 21): each side's state, the last day to answer, withdraw for
 * consultants and managers, and the answer given at reception for receptionists and managers (D201), one pair per
 * member who has not answered.
 */
export function CoupleRequestRow({ member, request }: { member: Member; request: Request }) {
  const api = useApi();
  const qc = useQueryClient();
  const { t, tAbout } = useLocale();
  const { success } = useFeedback();
  const errorText = useErrorText();
  const dates = useDateText();
  const { role } = useActingRole();
  const branchId = pilotBranchId();

  const withdraw = useSubmit<WithdrawCoupleRequestBody, unknown>((body, m) =>
    api.withdrawCoupleRequest(branchId, request.id, body, role!, m),
  );
  const desk = useSubmit<DeskAnswerCoupleRequestBody, unknown>((body, m) =>
    api.deskAnswerCoupleRequest(branchId, request.id, body, role!, m),
  );

  const canWithdraw = role === 'consultant' || role === 'manager';
  const canDesk = role === 'receptionist' || role === 'manager';
  const sides = [
    { id: member.id, name: member.display_name, answer: request.this_answer, form: member.form_of_address, key: 'this' },
    { id: request.other_member_id, name: request.other_display_name, answer: request.other_answer, form: request.other_form_of_address, key: 'other' },
  ];
  const state = (s: (typeof sides)[number]) => tAbout(s.form, s.answer ? 'partner.answered' : 'partner.waiting');

  const doWithdraw = async () => {
    if (!role) return;
    const done = await withdraw.submit({ expected_version: request.version });
    if (!done) return;
    await invalidateMembers(qc);
    success(t('feedback.linkWithdrawn'));
  };
  const doDesk = async (memberId: string, answer: 'confirm' | 'decline') => {
    if (!role) return;
    const done = await desk.submit({ member_id: memberId, answer });
    if (!done) return;
    await invalidateMembers(qc);
    success(t('feedback.deskAnswered'));
  };
  const error = withdraw.error ?? desk.error;

  return (
    <View style={styles.gap} testID="partner-request">
      <Text style={styles.bold}>{t('partner.pending')}</Text>
      {sides.map((s) => (
        <Text key={s.key} testID={`partner-request-${s.key}`}>
          {t('partner.sideState', { name: s.name, state: state(s) })}
        </Text>
      ))}
      <Text variant="muted" testID="partner-request-expires">
        {t('partner.expiresOn', { date: dates.long(localDate(request.expires_at)) })}
      </Text>
      {error ? <Banner kind="error" message={errorText(error)} testID="partner-request-error" /> : null}
      {canDesk
        ? sides
            .filter((s) => !s.answer)
            .map((s) => (
              <View key={s.id} style={styles.gap}>
                <Button
                  title={t('partner.deskConfirm', { name: s.name })}
                  variant="secondary"
                  loading={desk.pending}
                  onPress={() => void doDesk(s.id, 'confirm')}
                  testID={`desk-confirm-${s.id}`}
                />
                <Button
                  title={t('partner.deskDecline', { name: s.name })}
                  variant="secondary"
                  loading={desk.pending}
                  onPress={() => void doDesk(s.id, 'decline')}
                  testID={`desk-decline-${s.id}`}
                />
              </View>
            ))
        : null}
      {canWithdraw ? (
        <Button
          title={t('partner.withdraw')}
          variant="danger"
          loading={withdraw.pending}
          onPress={() => void doWithdraw()}
          testID="request-withdraw"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: 8 },
  bold: { fontWeight: '700' },
});
