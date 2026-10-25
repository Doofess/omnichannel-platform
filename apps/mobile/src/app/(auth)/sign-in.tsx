import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { isNetworkError, useErrorText } from '../../auth/errors';
import { LtrSentence } from '../../auth/LtrSentence';
import { useSingleFlight } from '../../auth/useActions';
import { appleSignInEnabled, googleSignInEnabled } from '../../env';
import { useLocale } from '../../i18n/LocaleProvider';
import { useApi } from '../../session/api';
import { supabase } from '../../session/supabase';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { Screen } from '../../ui/Screen';
import { Text } from '../../ui/Text';
import { TextField } from '../../ui/TextField';

type Mode = 'signIn' | 'signUp';
type Notice = { kind: 'resetSent' } | { kind: 'checkEmail'; email: string };

/** S-01. Email and password sign-in or sign-up, password reset, and the native Google and Apple buttons. */
export default function SignIn() {
  const api = useApi();
  const router = useRouter();
  const { t } = useLocale();
  const errorText = useErrorText();
  const { pending, run } = useSingleFlight();
  const [mode, setMode] = useState<Mode>('signIn');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  // A failure to read the configuration only hides the optional native buttons.
  const config = useQuery({ queryKey: ['auth-configuration'], queryFn: () => api.authConfiguration(), retry: false });
  const methods: readonly string[] = config.data?.signup_methods ?? [];
  const showGoogle = methods.includes('google') && googleSignInEnabled();
  const showApple = methods.includes('apple') && appleSignInEnabled();

  const supabaseError = (e: { code?: string; name?: string }): string => {
    if (e.code === 'invalid_credentials') return t('signIn.wrongCredentials');
    if (e.code === 'email_not_confirmed') return t('signIn.emailNotConfirmed');
    if (isNetworkError(e)) return t('common.networkError');
    return errorText('AUTH_FLOW_FAILED');
  };

  const submit = () =>
    run(async () => {
      setError(null);
      setNotice(null);
      const address = email.trim();
      try {
        if (mode === 'signIn') {
          const { error: failure } = await supabase.auth.signInWithPassword({ email: address, password });
          if (failure) setError(supabaseError(failure));
          return;
        }
        const { data, error: failure } = await supabase.auth.signUp({ email: address, password });
        if (failure) setError(supabaseError(failure));
        else if (!data.session) setNotice({ kind: 'checkEmail', email: address });
      } catch (e) {
        setError(errorText(e));
      }
    });

  const forgotPassword = () =>
    run(async () => {
      setError(null);
      setNotice(null);
      const address = email.trim();
      if (!address) {
        setError(t('signIn.enterEmail'));
        return;
      }
      try {
        // The answer is the same whether or not the address is registered.
        const { error: failure } = await supabase.auth.resetPasswordForEmail(address);
        if (failure && isNetworkError(failure)) {
          setError(t('common.networkError'));
          return;
        }
        setNotice({ kind: 'resetSent' });
      } catch (e) {
        setError(errorText(e));
      }
    });

  const nativeUnavailable = () => {
    setNotice(null);
    setError(errorText('AUTH_METHOD_UNAVAILABLE'));
  };

  return (
    <Screen>
      <View style={styles.logoWrap}>
        {/* The logo is opaque: on a deliberate white tile it reads the same in both themes. */}
        <View style={styles.logoTile}>
          <Image source={require('../../../assets/logo.png')} style={styles.logo} accessibilityIgnoresInvertColors />
        </View>
      </View>
      <Text variant="title">{mode === 'signIn' ? t('signIn.title') : t('signIn.signUp')}</Text>
      {showGoogle ? <Button title={t('signIn.google')} variant="secondary" onPress={nativeUnavailable} /> : null}
      {showApple ? <Button title={t('signIn.apple')} variant="secondary" onPress={nativeUnavailable} /> : null}
      {mode === 'signIn' ? <Text variant="muted">{t('signIn.emailPassword')}</Text> : null}
      <TextField label={t('signIn.email')} value={email} onChangeText={setEmail} keyboardType="email-address" testID="email" />
      <TextField label={t('signIn.password')} value={password} onChangeText={setPassword} secure testID="password" />
      {error ? <Banner kind="error" message={error} /> : null}
      {notice?.kind === 'resetSent' ? <Banner kind="info" message={t('signIn.resetSent')} /> : null}
      {notice?.kind === 'checkEmail' ? (
        <View accessibilityRole="alert">
          <LtrSentence text={t('signIn.checkEmail', { email: notice.email })} value={notice.email} />
        </View>
      ) : null}
      <Button
        title={mode === 'signIn' ? t('signIn.submit') : t('signIn.signUp')}
        onPress={submit}
        loading={pending}
        testID="submit"
      />
      {mode === 'signIn' ? <Button title={t('signIn.forgotPassword')} variant="secondary" onPress={forgotPassword} /> : null}
      <Button
        title={mode === 'signIn' ? t('signIn.signUp') : t('signIn.title')}
        variant="secondary"
        onPress={() => {
          setMode(mode === 'signIn' ? 'signUp' : 'signIn');
          setError(null);
          setNotice(null);
        }}
        testID="toggle-mode"
      />
      <Button title={t('branch.open')} variant="secondary" onPress={() => router.push('/branch-public')} testID="branch-link" />
    </Screen>
  );
}

const styles = StyleSheet.create({
  logoWrap: { alignItems: 'center' },
  logoTile: { backgroundColor: '#FFFFFF', borderRadius: 28, padding: 8 },
  logo: { width: 112, height: 112, borderRadius: 20 },
});
