import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import type { Appointment, Me, Tour } from '@omni/api-contract';
import { rolesAt } from '@omni/client-core/roles';
import { requestPowers, seesRequests } from '@omni/client-core/requests';
import { salesPowers, seesSales } from '@omni/client-core/sales';
import { staffPowers } from '@omni/client-core/staff';
import type { SessionEndReason } from '../../shared/bridge';
import { AuthCard } from '../auth/AuthCard';
import { DetailsForm } from '../auth/DetailsForm';
import { desktopRoute } from '../auth/gate';
import { IdleWarning } from '../auth/IdleWarning';
import { Pending } from '../auth/Pending';
import { SetPin } from '../auth/SetPin';
import { SignIn } from '../auth/SignIn';
import { StaffOnly } from '../auth/StaffOnly';
import { isFailure } from '../auth/support';
import { AccountPage } from '../account/AccountPage';
import { readThemePreference } from '../account/themePreference';
import { DeskPage } from '../desk/DeskPage';
import { CalendarPage } from '../calendar/CalendarPage';
import { BranchPage } from '../branch/BranchPage';
import { MembersPage } from '../members/MembersPage';
import { InboxPage } from '../inbox/InboxPage';
import { RequestsPage } from '../requests/RequestsPage';
import { SalesPage } from '../sales/SalesPage';
import { StaffPage } from '../staff/StaffPage';
import { useOpenRequests } from '../requests/useRequests';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Spinner';
import { StartupUpdate } from '../update/StartupUpdate';
import { UpdateButton } from '../update/UpdateButton';
import { UpdateRequired } from '../update/UpdateRequired';
import { useUpdate } from '../update/useUpdate';
import { Providers, useBridge, useLocale, type ThemePreference } from './Providers';
import { useActingRole } from './actingRole';
import { brandOf, rememberBrand } from './brand';
import { Shell } from './Shell';
import { endSessionInMemory } from './sessionEnd';
import type { Section } from './routes';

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

/** How often the sidebar's unread badge is re-read while the inbox is not open (main polls for toasts itself). */
const UNREAD_REFRESH_MS = 60_000;

type ThemeChoice = { preference: ThemePreference; change: (p: ThemePreference) => void };

/** The signed-in window, once the gate says `app`: calendar, inbox and account in the Slack-style shell. */
function AppSections({ me, theme, onMeChanged }: { me: Me; theme: ThemeChoice; onMeChanged: () => Promise<Me | null> }) {
  const bridge = useBridge();
  // null until the person picks a section: a role that may book its own tours (the receptionist) then starts on the desk page (D404), everyone else on the calendar.
  const [section, setSection] = useState<Section | null>(null);
  const [memberId, setMemberId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  // An appointment picked on the desk: the calendar opens on it, and is remounted for each pick.
  const [toOpen, setToOpen] = useState<Appointment | null>(null);
  const [toOpenTour, setToOpenTour] = useState<Tour | null>(null);
  const [unread, setUnread] = useState(0);
  const branchId = bridge.branch.pilotBranchId;
  const roles = rolesAt(me, branchId);
  const acting = useActingRole(roles, me.account_id, branchId, bridge.branch.pilotBranchId);
  const role = acting.role;
  // Without role_permissions (an older API) nobody may choose to return a workout.
  const actingPermissions = me.branches.find((b) => b.branch_id === branchId)?.role_permissions?.find((r) => r.role === role)?.permissions;
  const noChargeCancel = actingPermissions?.includes('credits.cancel_no_charge') ?? false;
  // Linking couples and selling a personal package follow the role's permissions too (D323); a missing list means none.
  const mayCouples = actingPermissions?.includes('members.couples') ?? false;
  const maySell = actingPermissions?.includes('packages.sell') ?? false;
  // Turning a staff member's access to the branch off or on follows staff.access of the acting role (D499); a missing list means none.
  const mayAccess = actingPermissions?.includes('staff.access') ?? false;
  // The desk belongs to receptionists and managers: acting as anything else leaves it for the calendar.
  // The Requests section and its badge follow the role's request permissions (D327); a role with none makes no call.
  const powers = requestPowers(actingPermissions);
  const showRequests = seesRequests(powers);
  // The Sales section follows reports.branch_totals or price_list.read of the acting role (D328); a missing list means none.
  const sales = salesPowers(actingPermissions);
  const showSales = seesSales(sales);
  // Appointment, desk, branch and hand-off gates follow the acting role's permissions (D335); a missing list means none.
  const staff = staffPowers(actingPermissions, role);
  const ownStaffId = me.branches.find((b) => b.branch_id === branchId)?.staff_id;
  const requestsState = useOpenRequests(branchId, role, powers, ownStaffId);
  const chosen: Section = section ?? (staff.deskVerify && staff.booksOwnTours ? 'desk' : 'calendar');
  const shown: Section =
    (chosen === 'desk' && !staff.deskVerify) ||
    (chosen === 'requests' && !showRequests) ||
    (chosen === 'sales' && !showSales) ||
    (chosen === 'staff' && !staff.staffAdmin)
      ? 'calendar'
      : chosen;
  const openAppointment = (a: Appointment) => {
    setToOpenTour(null);
    setToOpen(a);
    setSection('calendar');
  };
  const openTour = (x: Tour) => {
    setToOpen(null);
    setToOpenTour(x);
    setSection('calendar');
  };
  // A notice's target is read again, so the calendar opens on what the server says now; a failed read leaves the inbox as it is.
  const openTarget = async (target: { kind: string; id: string }) => {
    if (!role) return;
    if (target.kind === 'tour') {
      const r = await bridge.api.call('tour', branchId, target.id, role);
      if (r.ok && r.data) openTour(r.data);
    } else if (target.kind === 'appointment') {
      const r = await bridge.api.call('appointment', branchId, target.id, role);
      if (r.ok && r.data) openAppointment(r.data);
    }
  };

  useEffect(() => {
    let alive = true;
    const refresh = () =>
      void bridge.inbox.unreadCount().then((r) => {
        if (alive && r.ok) setUnread(r.data);
      });
    refresh();
    const timer = setInterval(refresh, UNREAD_REFRESH_MS);
    // A click on a Windows notification: open the inbox on that item (or the list, for the summary).
    const off = bridge.inbox.onOpen((id) => {
      setSection('inbox');
      setOpenId(id);
      refresh();
    });
    return () => {
      alive = false;
      clearInterval(timer);
      off();
    };
  }, [bridge]);

  const displayName = me.branches.find((b) => b.branch_id === branchId)?.staff_display_name ?? null;
  let page: ReactNode = null;
  if (shown === 'desk' && role)
    page = (
      <DeskPage
        branchId={branchId}
        role={role}
        staff={staff}
        displayName={displayName}
        ownStaffId={ownStaffId}
        onOpenAppointment={openAppointment}
        onOpenTour={openTour}
      />
    );
  else if (shown === 'requests' && role) page = <RequestsPage branchId={branchId} role={role} powers={powers} ownStaffId={ownStaffId} />;
  else if (shown === 'calendar')
    page = (
      <CalendarPage
        key={toOpen?.id ?? toOpenTour?.id ?? 'none'}
        branchId={branchId}
        roles={roles}
        role={role}
        ownStaffId={ownStaffId}
        accountId={me.account_id}
        openAppointment={toOpen}
        openTour={toOpenTour}
        noChargeCancel={noChargeCancel}
        requestPowers={powers}
        staff={staff}
      />
    );
  else if (shown === 'members')
    page = (
      <MembersPage
        accountId={me.account_id}
        branchId={branchId}
        role={role}
        ownStaffId={ownStaffId}
        selectedId={memberId}
        noChargeCancel={noChargeCancel}
        mayCouples={mayCouples}
        maySell={maySell}
        powers={powers}
        sales={sales}
        staff={staff}
        onOpenAppointment={openAppointment}
      />
    );
  else if (shown === 'sales' && role) page = <SalesPage branchId={branchId} role={role} powers={sales} />;
  else if (shown === 'staff' && role) page = <StaffPage branchId={branchId} role={role} ownStaffId={ownStaffId} mayAccess={mayAccess} />;
  else if (shown === 'branch') page = <BranchPage branchId={branchId} role={role} staff={staff} />;
  else if (shown === 'inbox' && role) page = (
      <InboxPage
        branchId={branchId}
        role={role}
        openId={openId}
        onUnreadChange={setUnread}
        onOpenTarget={(target) => void openTarget(target)}
        requestPowers={powers}
        ownStaffId={ownStaffId}
        onOpenRequest={() => void requestsState.reload()}
      />
    );
  else if (shown === 'account')
    page = (
      <AccountPage
        me={me}
        branchId={branchId}
        displayName={displayName}
        acting={acting}
        themePreference={theme.preference}
        onThemePreferenceChange={theme.change}
        onMeChanged={onMeChanged}
      />
    );

  return (
    <Shell
      section={shown}
      onSection={(s) => {
        if (s === 'calendar') {
          setToOpen(null);
          setToOpenTour(null);
        }
        setSection(s);
      }}
      onOpenMember={setMemberId}
      unread={unread}
      requestsOpen={requestsState.decidable}
      requests={showRequests}
      sales={showSales}
      desk={staff.deskVerify}
      staff={staff.staffAdmin}
      role={role}
    >
      {page}
    </Shell>
  );
}

type GateState = {
  accountId: string | null;
  /** True after the quick code of a forgotten PIN: the gate asks for a new PIN once, then `pinDone` clears it. */
  pinReset: boolean;
  ended: SessionEndReason | null;
  signedIn: (id: string, opts: { pinReset: boolean }) => void;
  pinDone: () => void;
  me: Me | undefined;
  meFailed: boolean;
  retryMe: () => void;
  refetchMe: () => Promise<Me | null>;
  theme: ThemeChoice;
};

/** Picks the screen. The order in `desktopRoute` is the whole rule: no data screen before a PIN is set. */
function Gate({ g }: { g: GateState }) {
  const { t } = useLocale();
  const bridge = useBridge();
  const signedIn = g.accountId !== null;
  const update = useUpdate();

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
    pinReset: g.pinReset,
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
    case 'set-pin':
      screen = g.accountId ? <SetPin accountId={g.accountId} onDone={g.pinDone} onSignOut={() => void bridge.auth.signOut()} /> : null;
      break;
    case 'details':
      screen = me ? <DetailsForm me={me} /> : null;
      break;
    case 'pending':
      screen = <Pending />;
      break;
    case 'staff-only':
      screen = <StaffOnly />;
      break;
    case 'app':
      screen = me ? <AppSections me={me} theme={g.theme} onMeChanged={g.refetchMe} /> : null;
      break;
  }

  // Gate order: the start-up update step, then a refused version, then the app. Until main has answered, nothing shows.
  const updateStatus = update.status;
  if (updateStatus === null) screen = null;
  else if (updateStatus.startup === 'pending') screen = <StartupUpdate state={updateStatus.state} />;
  else if (updateStatus.required) screen = <UpdateRequired update={update} />;
  // The round icon belongs to the running app: not over the start-up or the update-required screens.
  const showUpdateButton = updateStatus !== null && updateStatus.startup !== 'pending' && !updateStatus.required;

  // The icon and its dialog sit at this level, so the sign-out that a click-install causes cannot unmount them.
  return (
    <>
      {screen}
      {showUpdateButton ? <UpdateButton update={update} /> : null}
      {signedIn ? <IdleWarning /> : null}
    </>
  );
}

/** Owns the session facts (who, forgotten-PIN flag, why it ended) and the `me` query; language and form follow `me`. */
function Root() {
  const bridge = useBridge();
  const queryClient = useQueryClient();
  const [accountId, setAccountId] = useState<string | null>(null);
  const [pinReset, setPinReset] = useState(false);
  const [ended, setEnded] = useState<SessionEndReason | null>(null);
  const [themePreference, setThemePreference] = useState<ThemePreference>(readThemePreference);
  const meQuery = useMe(accountId);

  useEffect(
    () =>
      bridge.auth.onSessionEnded((reason) => {
        setAccountId(null);
        setPinReset(false);
        setEnded(reason);
        endSessionInMemory(queryClient); // nothing of the last session stays in memory
      }),
    [bridge, queryClient],
  );

  const me = meQuery.data;
  // `me` is undefined while signed out: useMe is keyed on the account and disabled without one.
  const brand = brandOf({ me, pilotBranchId: bridge.branch.pilotBranchId });
  // The PC keeps Gold's only once someone with a role at the branch has signed in here (D459).
  const linked = me != null && brand === 'golds';
  useEffect(() => {
    if (linked) rememberBrand();
  }, [linked]);
  return (
    <Providers
      me={me ? { language: me.language, form_of_address: me.form_of_address ?? null } : null}
      themePreference={themePreference}
      sessionKey={accountId}
      brand={brand}
    >
      <Gate
        g={{
          accountId,
          pinReset,
          ended,
          signedIn: (id, opts) => {
            setEnded(null);
            setPinReset(opts.pinReset);
            setAccountId(id);
          },
          pinDone: () => setPinReset(false),
          me,
          meFailed: meQuery.isError,
          retryMe: () => void meQuery.refetch(),
          refetchMe: async () => (await meQuery.refetch()).data ?? null,
          theme: { preference: themePreference, change: setThemePreference },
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
