import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { SessionTokens } from '@omni/api-contract';
import { useRef, useState } from 'react';
import { adoptSession } from '../auth/adoptSession';
import { isApiProblem, isRateLimited, retryAfter, useErrorText } from '../auth/errors';
import { useIdempotentCall, useSingleFlight } from '../auth/useActions';
import { useSignOutAction } from '../auth/useSignOutAction';
import { pilotBranchId } from '../env';
import { rolesAt } from '../gate';
import { useLocale } from '../i18n/LocaleProvider';
import { useApi } from '../session/api';
import { useActingRole, useMe } from '../session/SessionProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { CodeField } from '../ui/CodeField';
import { Screen } from '../ui/Screen';
import { Text } from '../ui/Text';
import { useCountdown } from '../ui/useCountdown';

const CODE_LENGTH = 6;
const RESEND_SECONDS = 60;

/** S-04. Staff verify a one-time SMS code at sign-in, unless a registered passkey replaces it. */
export default function StaffStepUp() {
  const api = useApi();
  const queryClient = useQueryClient();
  const me = useMe().data;
  const acting = useActingRole();
  const { t } = useLocale();
  const errorText = useErrorText();
  const call = useIdempotentCall();
  const { pending, run } = useSingleFlight();
  const countdown = useCountdown(0);
  const leaving = useSignOutAction();
  const [challenge, setChallenge] = useState<{ id: string; expiresAt: number } | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  // A code that verified must not be spent again when only adopting its session failed.
  const verified = useRef<{ session: Pick<SessionTokens, 'access_token' | 'refresh_token'> | undefined } | null>(null);

  // A failure to read the configuration only hides the optional passkey button.
  const config = useQuery({ queryKey: ['auth-configuration'], queryFn: () => api.authConfiguration(), retry: false });
  const branchId = pilotBranchId();
  const canContinueAsMember = me ? rolesAt(me, branchId).includes('member') : false;

  const send = () =>
    run(async () => {
      setError(null);
      try {
        const issued = await call('staff-start', (key) =>
          api.startStaffChallenge({ branch_id: branchId, method: 'sms' }, { idempotencyKey: key }),
        );
        const expiresAt = Date.parse(issued.expires_at);
        setChallenge({ id: issued.challenge_id, expiresAt: Number.isFinite(expiresAt) ? expiresAt : Infinity });
        setCode('');
        verified.current = null;
        countdown.start(RESEND_SECONDS);
      } catch (e) {
        if (isRateLimited(e)) countdown.start(retryAfter(e));
        else setError(errorText(e));
      }
    });

  const verify = () =>
    run(async () => {
      setError(null);
      if (!challenge) return;
      if (Date.now() > challenge.expiresAt) {
        setError(t('staff.codeExpired'));
        return;
      }
      try {
        if (!verified.current) {
          const answer = await call(`staff-verify:${challenge.id}:${code}`, (key) =>
            api.verifyStaffChallenge(challenge.id, { sms_code: code }, { idempotencyKey: key }),
          );
          verified.current = { session: answer.session };
        }
        await adoptSession(verified.current.session);
        verified.current = null;
        await queryClient.invalidateQueries({ queryKey: ['me'] });
      } catch (e) {
        // The server ended the challenge: the outcome of the check is unknown, so only a new code can go on (D198).
        setError(isApiProblem(e) && e.code === 'SMS_UNAVAILABLE' ? t('phone.checkFailed') : errorText(e));
      }
    });

  return (
    <Screen>
      <Text variant="title">{t('staff.title')}</Text>
      {challenge ? (
        <>
          <Text>{t('staff.codeSentTo')}</Text>
          <CodeField length={CODE_LENGTH} value={code} onChange={setCode} testID="code-input" />
        </>
      ) : null}
      {error ? <Banner kind="error" message={error} /> : null}
      {countdown.running ? <Text variant="muted">{t('common.tryAgainIn', { seconds: countdown.remaining })}</Text> : null}
      {challenge ? (
        <>
          <Button
            title={t('staff.verify')}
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
        </>
      ) : (
        <Button title={t('phone.send')} onPress={send} loading={pending} disabled={countdown.running} testID="send-code" />
      )}
      {config.data?.passkey_supported ? (
        <Button
          title={t('staff.passkey')}
          variant="secondary"
          onPress={() => setError(errorText('AUTH_METHOD_UNAVAILABLE'))}
        />
      ) : null}
      {canContinueAsMember ? (
        <Button title={t('staff.switchToMember')} variant="secondary" onPress={() => void acting.setRole('member')} />
      ) : null}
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
