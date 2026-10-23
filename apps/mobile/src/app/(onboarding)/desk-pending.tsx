import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useErrorText } from '../../auth/errors';
import { LtrSentence } from '../../auth/LtrSentence';
import { useIdempotentCall, useSingleFlight } from '../../auth/useActions';
import { useSignOutAction } from '../../auth/useSignOutAction';
import { useLocale } from '../../i18n/LocaleProvider';
import { useApi } from '../../session/api';
import { useMe } from '../../session/SessionProvider';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { formatWhen } from '../../ui/formatWhen';
import { Ltr } from '../../ui/Ltr';
import { Screen } from '../../ui/Screen';
import { Text } from '../../ui/Text';

/** D201. The member asked to be verified at the desk: show this screen at reception, then check again. */
export default function DeskPending() {
  const api = useApi();
  const queryClient = useQueryClient();
  const { t, lang } = useLocale();
  const errorText = useErrorText();
  const call = useIdempotentCall();
  const { pending, run } = useSingleFlight();
  const leaving = useSignOutAction();
  const deskState = useMe().data?.desk_verification;
  const desk = deskState?.state === 'open' ? deskState : null;
  const [error, setError] = useState<string | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['me'] });

  const checkAgain = () =>
    run(async () => {
      setError(null);
      await refresh();
    });

  const useCode = () =>
    run(async () => {
      setError(null);
      try {
        await call('desk-withdraw', (key) => api.withdrawDeskRequest({ idempotencyKey: key }));
      } catch (e) {
        setError(errorText(e));
      }
      // A closed request (approved or declined meanwhile) is also settled by re-reading the account.
      await refresh();
    });

  return (
    <Screen>
      <Text variant="title">{t('deskPending.title')}</Text>
      <Text>{t('deskPending.body')}</Text>
      {desk ? (
        <>
          <Text variant="muted">{t('deskPending.reference')}</Text>
          <Text variant="title">
            <Ltr>{desk.reference}</Ltr>
          </Text>
          <LtrSentence text={`⁦${desk.phone_e164}⁩`} value={desk.phone_e164} />
          <Text variant="muted">
            <Ltr>{formatWhen(desk.requested_at, lang)}</Ltr>
          </Text>
        </>
      ) : null}
      {error ? <Banner kind="error" message={error} /> : null}
      <Button title={t('deskPending.checkAgain')} onPress={checkAgain} loading={pending} testID="desk-check-again" />
      <Button
        title={t('deskPending.useCode')}
        variant="secondary"
        onPress={useCode}
        disabled={pending}
        testID="desk-use-code"
      />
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
