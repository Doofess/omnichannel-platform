import type { ActingRole } from '@omni/api-client';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { isApiProblem, useErrorText } from '../../auth/errors';
import { useIdempotentCall, useSingleFlight } from '../../auth/useActions';
import { useMyCard } from '../../cards/queries';
import { useSignOutAction } from '../../auth/useSignOutAction';
import { pilotBranchId } from '../../env';
import { rolesAt } from '../../gate';
import { applyDirection, useLocale } from '../../i18n/LocaleProvider';
import { reloadApp } from '../../i18n/reload';
import { useApi } from '../../session/api';
import { useActingRole, useMe } from '../../session/SessionProvider';
import { type ThemePreference, useTheme } from '../../theme/ThemeProvider';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { Chip } from '../../ui/Chip';
import { ListRow } from '../../ui/ListRow';
import { Ltr } from '../../ui/Ltr';
import { Screen } from '../../ui/Screen';
import { Text } from '../../ui/Text';

type Lang = 'he' | 'en';
type Form = 'masculine' | 'feminine' | 'prefer_not_to_say';
type Change = { language: Lang } | { form_of_address: Form };

/** S-06. Verified phone, appearance, language, form of address, active role and sign-out. */
export default function Account() {
  const api = useApi();
  const queryClient = useQueryClient();
  const me = useMe();
  const leaving = useSignOutAction();
  const { t } = useLocale();
  const errorText = useErrorText();
  const theme = useTheme();
  const acting = useActingRole();
  const call = useIdempotentCall();
  const { pending, run } = useSingleFlight();
  const router = useRouter();
  const myCard = useMyCard(pilotBranchId(), acting.role);
  const [error, setError] = useState<string | null>(null);

  // D197: the API records the verified phone; Supabase Auth holds none.
  const phone = me.data?.verified_phone_e164;
  const roles = me.data ? rolesAt(me.data, pilotBranchId()) : [];

  /** Saves one preference against the account version; a version conflict refetches and retries once. */
  const save = (change: Change) =>
    run(async () => {
      setError(null);
      let version = me.data?.account_version;
      if (version === undefined) return;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const expected = version;
        try {
          await call(`prefs:${JSON.stringify(change)}:${expected}`, (key) =>
            api.patchPreferences({ ...change, expected_version: expected }, { idempotencyKey: key }),
          );
          await queryClient.invalidateQueries({ queryKey: ['me'] });
          if ('language' in change && applyDirection(change.language)) void reloadApp(change.language).catch(() => {});
          return;
        } catch (e) {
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

  const chooseTheme = (p: ThemePreference) => {
    setError(null);
    theme.setPreference(p).catch(() => setError(errorText(null)));
  };

  const themes: [ThemePreference, string][] = [
    ['light', t('account.theme.light')],
    ['dark', t('account.theme.dark')],
    ['system', t('account.theme.system')],
  ];
  const forms: [Form, string][] = [
    ['masculine', t('account.form.masculine')],
    ['feminine', t('account.form.feminine')],
    ['prefer_not_to_say', t('account.form.preferNotToSay')],
  ];

  return (
    <Screen>
      <Text variant="title">{t('account.title')}</Text>
      {error ? <Banner kind="error" message={error} /> : null}

      {phone ? (
        <View style={styles.group}>
          <Text variant="muted">{t('account.phone')}</Text>
          <Text testID="account-phone">
            <Ltr>{phone.startsWith('+') ? phone : `+${phone}`}</Ltr>
          </Text>
        </View>
      ) : null}

      <View style={styles.group}>
        <Text variant="muted">{t('account.theme.label')}</Text>
        <View style={styles.chips}>
          {themes.map(([value, label]) => (
            <Chip
              key={value}
              label={label}
              selected={theme.preference === value}
              onPress={() => chooseTheme(value)}
              testID={`theme-${value}`}
            />
          ))}
        </View>
      </View>

      <View style={styles.group}>
        <Text variant="muted">{t('account.language.label')}</Text>
        <View style={styles.chips}>
          {(['he', 'en'] as const).map((value) => (
            <Chip
              key={value}
              label={t(`account.language.${value}`)}
              selected={me.data?.language === value}
              disabled={pending}
              onPress={() => {
                if (me.data?.language !== value) void save({ language: value });
              }}
              testID={`language-${value}`}
            />
          ))}
        </View>
      </View>

      <View style={styles.group}>
        <Text variant="muted">{t('account.form.label')}</Text>
        <View style={styles.chips}>
          {forms.map(([value, label]) => (
            <Chip
              key={value}
              label={label}
              selected={me.data?.form_of_address === value}
              disabled={pending}
              onPress={() => {
                if (me.data?.form_of_address !== value) void save({ form_of_address: value });
              }}
              testID={`form-${value}`}
            />
          ))}
        </View>
      </View>

      {roles.length > 1 ? (
        <View style={styles.group}>
          <Text variant="muted">{t('account.roles.label')}</Text>
          <View style={styles.chips}>
            {roles.map((r: ActingRole) => (
              <Chip
                key={r}
                label={t(`account.role.${r}`)}
                selected={acting.role === r}
                onPress={() => void acting.setRole(r)}
                testID={`role-${r}`}
              />
            ))}
          </View>
        </View>
      ) : null}

      {myCard.data ? (
        <ListRow
          title={t('account.myCard')}
          onPress={() => router.push(`/branch/team/${myCard.data!.staff_id}`)}
          testID="my-card"
        />
      ) : null}

      <ListRow title={t('colours.title')} onPress={() => router.push('/colours')} testID="colours-link" />

      <Button
        title={t('account.signOut')}
        variant="danger"
        loading={leaving.pending}
        onPress={() => void leaving.signOut()}
        testID="sign-out"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  group: { gap: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
