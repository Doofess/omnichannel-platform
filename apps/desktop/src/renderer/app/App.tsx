import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { Me } from '@omni/api-contract';
import { rolesAt } from '@omni/client-core/roles';
import type { SessionEndReason } from '../../shared/bridge';
import { AuthCard } from '../auth/AuthCard';
import { CodeEntry } from '../auth/CodeEntry';
import { DeskPending } from '../auth/DeskPending';
import { FormOfAddress } from '../auth/FormOfAddress';
import { desktopRoute } from '../auth/gate';
import { IdleWarning } from '../auth/IdleWarning';
import { Pending } from '../auth/Pending';
import { PhoneStep } from '../auth/PhoneStep';
import { SignIn } from '../auth/SignIn';
import { StaffOnly } from '../auth/StaffOnly';
import { isFailure } from '../auth/support';
import { CalendarPage } from '../calendar/CalendarPage';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Spinner';
import { Providers, useBridge, useLocale } from './Providers';
import { Shell } from './Shell';
import { SECTION_LABEL, type Section } from './routes';

/** The signed-in account, read through the bridge and kept per account id. Refetches when the window regains focus. */
function useMe(accountId: string | null) {
  const bridge = useBridge();
  return useQuery({
    queryKey: ['me', accountId],
    enabled: accountId !== null,
    refetchOnWindowFocus: true,
    retry: false,
    queryFn: async (): Promise<Me> => {
      const r = await bridge.api.call('me');
      if (isFailure(r)) throw new Error('me');
      return r.data;
    },
  });
}

/** The signed-in window, once the gate says `app`. Task 9 replaces the inbox and account placeholders. */
function AppSections({ me }: { me: Me }) {
  const { t } = useLocale();
  const bridge = useBridge();
  const [section, setSection] = useState<Section>('calendar');
  const branchId = bridge.branch.pilotBranchId;
  return (
    <Shell section={section} onSection={setSection}>
      {section === 'calendar' ? (
        <CalendarPage branchId={branchId} roles={rolesAt(me, branchId)} />
      ) : (
        <h1>{t(SECTION_LABEL[section])}</h1>
      )}
    </Shell>
  );
}

type GateState = {
  accountId: string | null;
  codeDone: boolean;
  ended: SessionEndReason | null;
  signedIn: (id: string, opts: { codeDone: boolean }) => void;
  markCodeDone: () => void;
  me: Me | undefined;
  meFailed: boolean;
  retryMe: () => void;
};

/** Picks the screen. The order in `desktopRoute` is the whole rule: no data screen before the desktop code. */
function Gate({ g }: { g: GateState }) {
  const { t, lang } = useLocale();
  const bridge = useBridge();
  const signedIn = g.accountId !== null;

  // Keyboard and pointer input keeps the idle timer fresh; the preload sends at most one ping per 5 s.
  useEffect(() => {
    if (!signedIn) return;
    const ping = () => bridge.activity();
    const events = ['keydown', 'pointerdown', 'pointermove', 'wheel'] as const;
    for (const e of events) window.addEventListener(e, ping, { passive: true });
    return () => {
      for (const e of events) window.removeEventListener(e, ping);
    };
  }, [bridge, signedIn]);

  const me = g.me;
  const route = desktopRoute({
    session: signedIn,
    me,
    desktopCodeDone: g.codeDone,
    pilotBranchId: bridge.branch.pilotBranchId,
  });

  let screen = null;
  switch (route) {
    case 'sign-in':
      screen = <SignIn notice={g.ended} onSignedIn={g.signedIn} />;
      break;
    case 'loading':
      screen = (
        <AuthCard title={t('common.loading')}>
          {g.meFailed ? (
            <>
              <Banner tone="danger">{t('auth.loadFailed')}</Banner>
              <div className="auth-actions">
                <Button variant="primary" onClick={g.retryMe}>
                  {t('common.retry')}
                </Button>
                <Button variant="quiet" onClick={() => void bridge.auth.signOut()}>
                  {t('account.signOut')}
                </Button>
              </div>
            </>
          ) : (
            <Spinner size={28} />
          )}
        </AuthCard>
      );
      break;
    case 'code':
      screen = (
        <CodeEntry
          start={() => bridge.auth.startDesktopCode(lang)}
          verify={(challengeId, code) => bridge.auth.verifyDesktopCode(challengeId, code)}
          onVerified={g.markCodeDone}
          onBack={() => void bridge.auth.signOut()}
          backLabel={t('account.signOut')}
        />
      );
      break;
    case 'phone':
      screen = <PhoneStep onVerified={g.markCodeDone} />;
      break;
    case 'desk-pending':
      screen = me?.desk_verification ? <DeskPending desk={me.desk_verification} /> : null;
      break;
    case 'form-of-address':
      screen = me ? <FormOfAddress me={me} /> : null;
      break;
    case 'pending':
      screen = <Pending />;
      break;
    case 'staff-only':
      screen = <StaffOnly />;
      break;
    case 'app':
      screen = me ? <AppSections me={me} /> : null;
      break;
  }

  return (
    <>
      {screen}
      {signedIn ? <IdleWarning /> : null}
    </>
  );
}

/** Owns the session facts (who, code done, why it ended) and the `me` query; language and form follow `me`. */
function Root() {
  const bridge = useBridge();
  const queryClient = useQueryClient();
  const [accountId, setAccountId] = useState<string | null>(null);
  const [codeDone, setCodeDone] = useState(false);
  const [ended, setEnded] = useState<SessionEndReason | null>(null);
  const meQuery = useMe(accountId);

  useEffect(
    () =>
      bridge.auth.onSessionEnded((reason) => {
        setAccountId(null);
        setCodeDone(false);
        setEnded(reason);
        queryClient.clear(); // nothing of the last session stays in memory
      }),
    [bridge, queryClient],
  );

  const me = meQuery.data;
  return (
    <Providers
      me={me ? { language: me.language, form_of_address: me.form_of_address ?? null } : null}
      themePreference="system"
    >
      <Gate
        g={{
          accountId,
          codeDone,
          ended,
          signedIn: (id, opts) => {
            setEnded(null);
            setCodeDone(opts.codeDone);
            setAccountId(id);
          },
          markCodeDone: () => setCodeDone(true),
          me,
          meFailed: meQuery.isError,
          retryMe: () => void meQuery.refetch(),
        }}
      />
    </Providers>
  );
}

export function App() {
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <Root />
    </QueryClientProvider>
  );
}
