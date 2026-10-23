import { QueryClient, useQueryClient } from '@tanstack/react-query';
import { t as translate, type StringKey } from '@omni/strings';
import { render, screen, waitFor } from '@testing-library/react-native';
import { View } from 'react-native';
import type { ReactElement, ReactNode } from 'react';
import { LocaleProvider } from '../../src/i18n/LocaleProvider';
import { SessionProvider, useMe } from '../../src/session/SessionProvider';
import { ThemeProvider } from '../../src/theme/ThemeProvider';
import { mockApi, mockSupabase, PILOT_BRANCH } from './mocks';

export const baseMe = {
  account_id: 'a1',
  account_version: 3,
  language: 'he' as const,
  profile_completion_required: false,
  phone_verification_required: false,
  verified_phone_e164: '+972500009999' as string | null,
  branches: [] as unknown[],
  capabilities: [],
  passkey_enrollment_available: false,
};

export const staffMe = (extraRoles: string[] = []) => ({
  ...baseMe,
  branches: [
    {
      branch_id: PILOT_BRANCH,
      admission: extraRoles.includes('member') ? 'admitted' : undefined,
      staff_roles: ['trainer'],
      staff_step_up_required: true,
    },
  ],
});

/** Hebrew copy in the slash form, as an account with no stated form of address reads it. */
export const he = (key: StringKey, args?: Record<string, string | number>) =>
  translate(key, { lang: 'he', form: 'slash' }, args);

let captured: QueryClient | null = null;
export const queryClient = (): QueryClient => {
  if (!captured) throw new Error('renderScreen has not run');
  return captured;
};

function Capture() {
  captured = useQueryClient();
  return null;
}

function Ready({ children, signedOut }: { children: ReactNode; signedOut: boolean }) {
  const me = useMe();
  if (signedOut) return <LocaleProvider me={null}>{children}</LocaleProvider>;
  if (!me.data) return null;
  return (
    <LocaleProvider me={me.data}>
      <View testID="screen-ready">{children}</View>
    </LocaleProvider>
  );
}

/**
 * Renders a screen inside the real session, query and locale providers, once `me()` has answered. `me: null` renders
 * it signed out, in the device language.
 */
export async function renderScreen(
  ui: ReactElement,
  me: unknown = { ...baseMe, form_of_address: 'prefer_not_to_say' },
) {
  const signedOut = me === null;
  captured = null;
  if (signedOut) mockSupabase.auth.getSession.mockResolvedValue({ data: { session: null }, error: null } as never);
  else mockApi.me.mockResolvedValue(me);
  const view = await render(
    <ThemeProvider>
      <SessionProvider>
        <Capture />
        <Ready signedOut={signedOut}>{ui}</Ready>
      </SessionProvider>
    </ThemeProvider>,
  );
  if (!signedOut) await waitFor(() => expect(screen.getByTestId('screen-ready')).toBeTruthy());
  return view;
}

/** How `Ltr` renders text: inside LRI/PDI isolates. */
export const isolated = (text: string) => `\u2066${text}\u2069`;
