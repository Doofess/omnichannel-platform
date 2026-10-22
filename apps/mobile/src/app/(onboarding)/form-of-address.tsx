import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { isApiProblem, useErrorText } from '../../auth/errors';
import { useIdempotentCall, useSingleFlight } from '../../auth/useActions';
import { useSignOutAction } from '../../auth/useSignOutAction';
import { useLocale } from '../../i18n/LocaleProvider';
import { useApi } from '../../session/api';
import { useMe } from '../../session/SessionProvider';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { Screen } from '../../ui/Screen';
import { Text } from '../../ui/Text';

type Choice = 'masculine' | 'feminine' | 'prefer_not_to_say';

/** S-08. The member picks a Hebrew form of address; it is saved against the account version. */
export default function FormOfAddress() {
  const api = useApi();
  const queryClient = useQueryClient();
  const me = useMe();
  const { t } = useLocale();
  const errorText = useErrorText();
  const call = useIdempotentCall();
  const { pending, run } = useSingleFlight();
  const leaving = useSignOutAction();
  const [error, setError] = useState<string | null>(null);

  const save = (choice: Choice) =>
    run(async () => {
      setError(null);
      let version = me.data?.account_version;
      if (version === undefined) return;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const expected = version;
        try {
          await call(`profile:${choice}:${expected}`, (key) =>
            api.putSignupProfile({ form_of_address: choice, expected_version: expected }, { idempotencyKey: key }),
          );
          await queryClient.invalidateQueries({ queryKey: ['me'] });
          return;
        } catch (e) {
          // Someone changed the account since it was read: read it again and retry once with the new version.
          if (attempt === 0 && isApiProblem(e) && e.code === 'VERSION_CONFLICT') {
            const fresh = await me.refetch();
            if (fresh.data) {
              version = fresh.data.account_version;
              continue;
            }
          }
          setError(errorText(e));
          return;
        }
      }
    });

  return (
    <Screen>
      <Text variant="title">{t('formOfAddress.title')}</Text>
      <Text variant="muted">{t('formOfAddress.subtitle')}</Text>
      {error ? <Banner kind="error" message={error} /> : null}
      <Button title={t('formOfAddress.masculine')} variant="secondary" disabled={pending} onPress={() => save('masculine')} />
      <Button title={t('formOfAddress.feminine')} variant="secondary" disabled={pending} onPress={() => save('feminine')} />
      <Button
        title={t('formOfAddress.preferNotToSay')}
        variant="secondary"
        disabled={pending}
        onPress={() => save('prefer_not_to_say')}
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
