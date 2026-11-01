import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Linking } from 'react-native';
import { isRateLimited, retryAfter, useErrorText } from '../../auth/errors';
import { useSingleFlight } from '../../auth/useActions';
import { useAdmissionCheck, useLastAdmission } from '../../auth/useAdmissionCheck';
import { useSignOutAction } from '../../auth/useSignOutAction';
import { useLocale } from '../../i18n/LocaleProvider';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { Screen } from '../../ui/Screen';
import { Text } from '../../ui/Text';
import { useCountdown } from '../../ui/useCountdown';

/** S-03. The verified phone is not registered at the branch yet: wait, message the branch, or check again. */
export default function Pending() {
  const { t } = useLocale();
  const router = useRouter();
  const errorText = useErrorText();
  const checkAdmission = useAdmissionCheck();
  const admission = useLastAdmission();
  const { pending, run } = useSingleFlight();
  const countdown = useCountdown(0);
  const leaving = useSignOutAction();
  const [error, setError] = useState<string | null>(null);
  const [stillPending, setStillPending] = useState(false);

  // The link exists only in an admission answer, and only a web link to the branch is opened.
  const whatsapp = admission?.branch_whatsapp_url;
  const showWhatsapp = typeof whatsapp === 'string' && whatsapp.startsWith('https://');

  const checkAgain = () =>
    run(async () => {
      setError(null);
      setStillPending(false);
      const outcome = await checkAdmission();
      if ('error' in outcome) {
        if (isRateLimited(outcome.error)) countdown.start(retryAfter(outcome.error));
        else setError(errorText(outcome.error));
      } else if (outcome.result.state !== 'admitted') {
        setStillPending(true);
      }
    });

  return (
    <Screen>
      <Text variant="title">{t('pending.title')}</Text>
      <Text>{t('pending.body')}</Text>
      {stillPending ? <Banner kind="info" message={t('pending.stillPending')} /> : null}
      {error ? <Banner kind="error" message={error} /> : null}
      {countdown.running ? <Text variant="muted">{t('common.tryAgainIn', { seconds: countdown.remaining })}</Text> : null}
      {showWhatsapp ? (
        <Button title={t('pending.whatsapp')} variant="secondary" onPress={() => void Linking.openURL(whatsapp)} />
      ) : null}
      <Button
        title={t('pending.checkAgain')}
        onPress={checkAgain}
        loading={pending}
        disabled={countdown.running}
        testID="check-again"
      />
      <Button title={t('branch.open')} variant="secondary" onPress={() => router.push('/branch-public')} testID="branch-link" />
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
