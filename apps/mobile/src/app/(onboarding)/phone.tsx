import type { SessionTokens } from '@omni/api-contract';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { adoptSession } from '../../auth/adoptSession';
import { isApiProblem, isRateLimited, retryAfter, useErrorText } from '../../auth/errors';
import { LtrSentence } from '../../auth/LtrSentence';
import { normalizePhone, secondsUntil } from '../../auth/phone';
import { useIdempotentCall, useSingleFlight } from '../../auth/useActions';
import { useAdmissionCheck } from '../../auth/useAdmissionCheck';
import { useSignOutAction } from '../../auth/useSignOutAction';
import { useLocale } from '../../i18n/LocaleProvider';
import { pilotBranchId } from '../../env';
import { useApi } from '../../session/api';
import { useMe } from '../../session/SessionProvider';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { CodeField } from '../../ui/CodeField';
import { Screen } from '../../ui/Screen';
import { Text } from '../../ui/Text';
import { TextField } from '../../ui/TextField';
import { useCountdown } from '../../ui/useCountdown';

const CODE_LENGTH = 6;

/** What a successful verification left to do: adopt its session, then ask for admission. */
type Verified = { session: Pick<SessionTokens, 'access_token' | 'refresh_token'> | undefined; adopted: boolean };

/** S-02. The member enters a phone number, receives a six-digit WhatsApp code and verifies it. */
export default function Phone() {
  const api = useApi();
  const { t } = useLocale();
  const errorText = useErrorText();
  const call = useIdempotentCall();
  const checkAdmission = useAdmissionCheck();
  const queryClient = useQueryClient();
  const { pending, run } = useSingleFlight();
  const countdown = useCountdown(0);
  const leaving = useSignOutAction();
  const deskState = useMe().data?.desk_verification?.state;
  const declined = deskState === 'declined';
  const expired = deskState === 'expired';
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [input, setInput] = useState('+972');
  const [phone, setPhone] = useState('');
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  // A verification that succeeded must not be asked for again when only a later step failed.
  const verified = useRef<Verified | null>(null);

  const send = () =>
    run(async () => {
      setError(null);
      const e164 = normalizePhone(input);
      if (!e164) {
        setError(errorText('PHONE_INVALID'));
        return;
      }
      try {
        const issued = await call(`start:${e164}`, (key) =>
          api.startPhoneChallenge({ phone_e164: e164 }, { idempotencyKey: key }),
        );
        verified.current = null;
        setPhone(e164);
        setChallengeId(issued.challenge_id);
        setCode('');
        setStep('code');
        countdown.start(secondsUntil(issued.resend_after));
      } catch (e) {
        if (isRateLimited(e)) countdown.start(retryAfter(e));
        else setError(errorText(e));
      }
    });

  // D201: no code arrived. A desk request lets reception verify the person; the gate then moves to /desk-pending.
  const openDesk = () =>
    run(async () => {
      setError(null);
      try {
        await call(`desk:${phone}`, (key) =>
          api.openDeskRequest({ branch_id: pilotBranchId(), phone_e164: phone }, { idempotencyKey: key }),
        );
        await queryClient.invalidateQueries({ queryKey: ['me'] });
      } catch (e) {
        setError(errorText(e));
      }
    });

  const verify = () =>
    run(async () => {
      setError(null);
      if (!challengeId) return;
      try {
        if (!verified.current) {
          const answer = await call(`verify:${challengeId}:${code}`, (key) =>
            api.verifyPhoneChallenge(challengeId, { code }, { idempotencyKey: key }),
          );
          verified.current = { session: answer.session, adopted: false };
        }
        if (!verified.current.adopted) {
          await adoptSession(verified.current.session);
          verified.current = { session: undefined, adopted: true };
        }
      } catch (e) {
        // The server ended the challenge: the outcome of the check is unknown, so only a new code can go on (D198).
        setError(isApiProblem(e) && e.code === 'CODE_UNAVAILABLE' ? t('phone.checkFailed') : errorText(e));
        return;
      }
      const outcome = await checkAdmission();
      if ('error' in outcome) {
        if (isRateLimited(outcome.error)) countdown.start(retryAfter(outcome.error));
        else setError(errorText(outcome.error));
      }
    });

  const changeNumber = () => {
    verified.current = null;
    setStep('phone');
    setChallengeId(null);
    setCode('');
    setError(null);
    countdown.start(0);
  };

  return (
    <Screen>
      <Text variant="title">{t('phone.title')}</Text>
      <Text variant="muted">{t('phone.neutral')}</Text>
      {declined ? <Banner kind="error" message={t('deskPending.declined')} /> : null}
      {expired ? <Banner kind="error" message={t('deskPending.expired')} /> : null}
      {step === 'phone' ? (
        <TextField
          label={t('phone.field')}
          value={input}
          onChangeText={setInput}
          keyboardType="phone-pad"
          testID="phone-input"
        />
      ) : (
        <View style={{ gap: 16 }}>
          <LtrSentence text={t('phone.codeSentTo', { phone })} value={phone} />
          <Text variant="muted">{t('phone.codeField')}</Text>
          <CodeField length={CODE_LENGTH} value={code} onChange={setCode} testID="code-input" />
        </View>
      )}
      {error ? <Banner kind="error" message={error} /> : null}
      {countdown.running ? <Text variant="muted">{t('common.tryAgainIn', { seconds: countdown.remaining })}</Text> : null}
      {step === 'phone' ? (
        <Button title={t('phone.send')} onPress={send} loading={pending} disabled={countdown.running} testID="send-code" />
      ) : (
        <>
          <Button
            title={t('phone.verify')}
            onPress={verify}
            loading={pending}
            disabled={code.length < CODE_LENGTH}
            testID="verify"
          />
          <Button
            title={t('phone.resend')}
            variant="secondary"
            onPress={send}
            disabled={pending || countdown.running}
            testID="resend"
          />
          <Button title={t('phone.changeNumber')} variant="secondary" onPress={changeNumber} testID="change-number" />
          {!countdown.running ? (
            <Button
              title={t('phone.deskInstead')}
              variant="secondary"
              onPress={openDesk}
              disabled={pending}
              testID="desk-instead"
            />
          ) : null}
        </>
      )}
    <Button
        title={t('account.signOut')}
        variant="secondary"
        disabled={leaving.pending}
        onPress={() => void leaving.signOut()}
        testID="sign-out"
      />
    </Screen>
  );
}
