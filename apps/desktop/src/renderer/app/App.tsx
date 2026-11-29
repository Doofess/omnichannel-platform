import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Appointment, Me, Tour } from '@omni/api-contract';
import { branchEntry, branchOptions, rolesAt, showsSwitchRow } from '@omni/client-core/roles';
import { requestPowers } from '@omni/client-core/requests';
import { salesPowers, seesSales } from '@omni/client-core/sales';
import { staffPowers } from '@omni/client-core/staff';
import type { SessionEndReason } from '../../shared/bridge';
import { AuthCard } from '../auth/AuthCard';
import { BranchChooser } from '../auth/BranchChooser';
import { DetailsForm } from '../auth/DetailsForm';
import { automaticBranch, desktopRoute, type DesktopRoute } from '../auth/gate';
import { IdleWarning } from '../auth/IdleWarning';
import { Pending } from '../auth/Pending';
import { SetPin } from '../auth/SetPin';
import { SignIn } from '../auth/SignIn';
import { StaffOnly } from '../auth/StaffOnly';
import { isFailure } from '../auth/support';
import { AccountPage } from '../account/AccountPage';
import { readThemePreference } from '../account/themePreference';
import { DeskPage } from '../desk/DeskPage';
import { greetingName } from '../desk/greeting';
import { CalendarPage } from '../calendar/CalendarPage';
import { BranchPage } from '../branch/BranchPage';
import { MembersPage } from '../members/MembersPage';
import { ActivityPage } from '../activity/ActivityPage';
import { SalesPage } from '../sales/SalesPage';
import { StaffPage } from '../staff/StaffPage';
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
import { clearBranchQueries, endSessionInMemory } from './sessionEnd';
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

/** How often the Activity badge is re-read (main polls for toasts itself). */
const UNREAD_REFRESH_MS = 60_000;

type ThemeChoice = { preference: ThemePreference; change: (p: ThemePreference) => void };

/** The signed-in window, once the gate says `app`: calendar, inbox and account in the Slack-style shell. */
function AppSections({
  me,
  branchId,
  theme,
  onMeChanged,
  onSwitchBranch,
}: {
  me: Me;
  branchId: string;
  theme: ThemeChoice;
  onMeChanged: () => Promise<Me | null>;
  /** Opens the branch chooser; given only when the person lists two or more branches (the Settings row). */
  onSwitchBranch?: (() => void) | undefined;
}) {
  const bridge = useBridge();
  const { lang } = useLocale();
  // null until the person picks a section: a role that may book its own tours (the receptionist) then starts on the desk page (D404), everyone else on the calendar.
  const [section, setSection] = useState<Section | null>(null);
  const [memberId, setMemberId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  // An appointment picked on the desk: the calendar opens on it, and is remounted for each pick.
  const [toOpen, setToOpen] = useState<Appointment | null>(null);
  const [toOpenTour, setToOpenTour] = useState<Tour | null>(null);
  const [unread, setUnread] = useState(0);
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
  // Changing another person's phone number from the staff card follows accounts.recover of the acting role (S07, D513); a missing list means none.
  const mayRecover = actingPermissions?.includes('accounts.recover') ?? false;
  // The desk belongs to receptionists and managers: acting as anything else leaves it for the calendar.
  // The Requests section and its badge follow the role's request permissions (D327); a role with none makes no call.
  const powers = requestPowers(actingPermissions);
  // The Sales section follows reports.branch_totals or price_list.read of the acting role (D328); a missing list means none.
  const sales = salesPowers(actingPermissions);
  const showSales = seesSales(sales);
  // Appointment, desk, branch and hand-off gates follow the acting role's permissions (D335); a missing list means none.
  const staff = staffPowers(actingPermissions, role);
  const ownStaffId = me.branches.find((b) => b.branch_id === branchId)?.staff_id;
  const chosen: Section = section ?? (staff.deskVerify && staff.booksOwnTours ? 'desk' : 'calendar');
  const shown: Section =
    (chosen === 'desk' && !staff.deskVerify) ||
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
  // A notice's target is read again, so the calendar opens on what the server says now; a failed read leaves Activity as it is.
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

  // The Activity count is main's, read for the acting role (D380): again when the role changes, every minute, and whenever the page asks.
  const countFor = useRef<{ role: typeof role; alive: boolean }>({ role, alive: true });
  countFor.current.role = role;
  const refreshCount = useCallback(() => {
    // A reply for a role that is no longer the acting one is dropped; the effect below asks again for the new role.
    const asked = countFor.current.role;
    void bridge.inbox.unreadCount(asked ?? undefined).then((r) => {
      if (countFor.current.alive && countFor.current.role === asked && r.ok) setUnread(r.data);
    });
  }, [bridge]);
  useEffect(() => {
    // The count belongs to one acting role (D380): a new role shows no badge until its own count answers.
    setUnread(0);
    countFor.current.alive = true;
    refreshCount();
    const timer = setInterval(refreshCount, UNREAD_REFRESH_MS);
    return () => {
      countFor.current.alive = false;
      clearInterval(timer);
    };
  }, [refreshCount, role]);
  useEffect(() => {
    // A click on a Windows notification: open Activity on that notice (or on the list, for the summary).
    const off = bridge.inbox.onOpen((id) => {
      setSection('activity');
      setOpenId(id);
      refreshCount();
    });
    return off;
  }, [bridge, refreshCount]);

  const here = me.branches.find((b) => b.branch_id === branchId);
  const displayName = here?.staff_display_name ?? null;
  // The Home greeting uses the saved first name (Q1, D542); Settings keeps the full display name.
  const greeting = greetingName(here);
  // The Settings row names the branch in the screen language, falling back to the other one.
  const branchName = (lang === 'he' ? (here?.branch_name_he ?? here?.branch_name_en) : (here?.branch_name_en ?? here?.branch_name_he)) ?? null;
  let page: ReactNode = null;
  if (shown === 'desk' && role)
    page = (
      <DeskPage
        branchId={branchId}
        role={role}
        staff={staff}
        displayName={greeting}
        ownStaffId={ownStaffId}
        onOpenAppointment={openAppointment}
        onOpenTour={openTour}
      />
    );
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
  else if (shown === 'staff' && role) page = <StaffPage branchId={branchId} role={role} ownStaffId={ownStaffId} mayAccess={mayAccess} maySignOut={staff.revokesStaffSessions} mayRecover={mayRecover} />;
  else if (shown === 'branch') page = <BranchPage branchId={branchId} role={role} staff={staff} />;
  else if (shown === 'activity' && role) page = (
      <ActivityPage
        branchId={branchId}
        role={role}
        powers={powers}
        ownStaffId={ownStaffId}
        openId={openId}
        onCountChange={refreshCount}
        onOpenTarget={(target) => void openTarget(target)}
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
        {...(onSwitchBranch ? { branch: { name: branchName, onSwitch: onSwitchBranch } } : {})}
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
  /** Which screen shows (`desktopRoute`, computed by the root, which also runs the automatic branch choice). */
  route: DesktopRoute;
  /** True after the quick code of a forgotten PIN: the gate asks for a new PIN once, then `pinDone` clears it. */
  pinReset: boolean;
  /** The branch this session works in; null until one is chosen. */
  branchId: string | null;
  lastBranchId: string | null;
  /** The Switch branch row was used (the chooser shows with the current branch preselected), or the branch in use ended. */
  asked: boolean;
  onChosen: (branchId: string) => void;
  onSwitch: () => void;
  ended: SessionEndReason | null;
  signedIn: (id: string, opts: { pinReset: boolean }) => void;
  pinDone: () => void;
  me: Me | undefined;
  /** Reading `me` failed, or the automatic branch choice was refused. */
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
  const route = g.route;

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
    case 'choose-branch': {
      if (!me || !g.accountId) break;
      const options = branchOptions(me, { staffOnly: true });
      const entry = branchEntry(options, { lastBranchId: g.lastBranchId, fallbackBranchId: bridge.branch.pilotBranchId, fresh: true });
      // From Settings the current branch is preselected; after sign-in or a branch that ended, the last-used one, else the build's, else the first usable.
      const preselect = g.asked && g.branchId !== null ? g.branchId : entry.kind === 'choose' ? entry.preselect : null;
      screen = (
        <BranchChooser
          options={options}
          preselect={preselect}
          accountId={g.accountId}
          onChosen={g.onChosen}
          onSignOut={() => void bridge.auth.signOut()}
        />
      );
      break;
    }
    case 'details':
      screen = me && g.branchId ? <DetailsForm me={me} branchId={g.branchId} /> : null;
      break;
    case 'pending':
      screen = <Pending />;
      break;
    case 'staff-only':
      screen = <StaffOnly />;
      break;
    case 'app':
      screen =
        me && g.branchId ? (
          <AppSections
            key={g.branchId}
            me={me}
            branchId={g.branchId}
            theme={g.theme}
            onMeChanged={g.refetchMe}
            onSwitchBranch={showsSwitchRow(branchOptions(me, { staffOnly: true })) ? g.onSwitch : undefined}
          />
        ) : null;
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
  // The branch this session works in, the one last used on this PC (read from the remembered tile at sign-in), and whether
  // the person asked to choose again from Settings.
  const [branchId, setBranchId] = useState<string | null>(null);
  const [lastBranchId, setLastBranchId] = useState<string | null>(null);
  const [lastRead, setLastRead] = useState(false);
  const [asked, setAsked] = useState(false);
  // Between a branch ending and the fresh `me` that shows what is left, nothing is chosen from the stale rows.
  const [refreshing, setRefreshing] = useState(false);
  const [autoFailed, setAutoFailed] = useState(false);
  const signInCount = useRef(0);
  const [ended, setEnded] = useState<SessionEndReason | null>(null);
  const [themePreference, setThemePreference] = useState<ThemePreference>(readThemePreference);
  const meQuery = useMe(accountId);

  useEffect(
    () =>
      bridge.auth.onSessionEnded((reason) => {
        signInCount.current += 1; // an answer still out about the last sign-in belongs to nobody
        setAccountId(null);
        setPinReset(false);
        setBranchId(null);
        setLastBranchId(null);
        setLastRead(false);
        setAsked(false);
        setRefreshing(false);
        setAutoFailed(false);
        setEnded(reason);
        endSessionInMemory(queryClient); // nothing of the last session stays in memory
      }),
    [bridge, queryClient],
  );

  // The branch in use ended but the session stays: back to the chooser (or the one branch left), from a fresh `me`.
  useEffect(
    () =>
      bridge.branch.onEnded(() => {
        setBranchId(null);
        // The person is asked even when one usable branch is left: they see why the branch ended and pick where to go on.
        setAsked(true);
        clearBranchQueries(queryClient);
        setRefreshing(true);
        void queryClient.refetchQueries({ queryKey: ['me'] }).finally(() => setRefreshing(false));
      }),
    [bridge, queryClient],
  );

  const me = meQuery.data;
  // The route waits for the remembered tile (the last-used branch) and for a fresh `me` after a branch ended.
  const routeMe = lastRead && !refreshing ? me : undefined;
  const route = desktopRoute({
    session: accountId !== null,
    me: routeMe,
    pinReset,
    pilotBranchId: bridge.branch.pilotBranchId,
    branchId,
    lastBranchId,
    asked,
  });
  // The branch in use is not usable in a fresh `me` and no branch-ended event said so (its roles were taken away, or the
  // read came first): the same path as a branch that ended. The person is asked, also with one usable branch left.
  const lost =
    branchId !== null && routeMe !== undefined && !branchOptions(routeMe, { staffOnly: true }).some((o) => o.branchId === branchId && o.state === 'usable');
  useEffect(() => {
    if (!lost) return;
    setBranchId(null);
    setAsked(true);
    clearBranchQueries(queryClient);
  }, [lost, queryClient]);
  // One usable staff branch and none chosen yet: enter it without asking, while the screen reads Loading.
  const auto =
    route === 'loading' && !autoFailed && branchId === null
      ? automaticBranch({ me: routeMe, pilotBranchId: bridge.branch.pilotBranchId, lastBranchId })
      : null;
  useEffect(() => {
    if (auto === null) return;
    let alive = true;
    void bridge.branch.choose(auto).then((r) => {
      if (!alive) return;
      if (isFailure(r)) {
        setAutoFailed(true);
        void queryClient.refetchQueries({ queryKey: ['me'] });
      } else {
        setBranchId(auto);
      }
    });
    return () => {
      alive = false;
    };
  }, [auto, bridge, queryClient]);

  // The bridge accepted a choice. A new branch starts from nothing (no query of the last one, no kept members list);
  // the same branch (Continue from Settings) keeps what it has. `me` is read again first: a new code proof changes its rows.
  const chosen = async (id: string) => {
    await queryClient.refetchQueries({ queryKey: ['me'] });
    if (id !== branchId) clearBranchQueries(queryClient);
    setBranchId(id);
    setAsked(false);
  };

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
          route,
          pinReset,
          branchId,
          lastBranchId,
          asked,
          onChosen: (id) => void chosen(id),
          onSwitch: () => setAsked(true),
          ended,
          signedIn: (id, opts) => {
            setEnded(null);
            setPinReset(opts.pinReset);
            setBranchId(null);
            setAsked(false);
            setAutoFailed(false);
            setRefreshing(false);
            setLastBranchId(null);
            setLastRead(false);
            setAccountId(id);
            // The tile remembers the branch last worked in; the chooser preselects it.
            const mine = ++signInCount.current;
            void bridge.auth.remembered().then((r) => {
              if (mine !== signInCount.current) return;
              setLastBranchId(isFailure(r) ? null : (r.data.find((u) => u.accountId === id)?.lastBranchId ?? null));
              setLastRead(true);
            });
          },
          pinDone: () => setPinReset(false),
          me,
          meFailed: meQuery.isError || autoFailed,
          retryMe: () => {
            setAutoFailed(false);
            void meQuery.refetch();
          },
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
