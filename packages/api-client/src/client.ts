import { z } from 'zod';
import {
  ActivityCount,
  ActivityItem,
  AdmissionResult,
  Appointment,
  AppointmentContact,
  AppointmentSearchHit,
  AppointmentType,
  Availability,
  AuthConfiguration,
  BranchInfo,
  Certificate,
  Couple,
  CoupleResult,
  CreatePackageResult,
  CreditRequest,
  CreditRequestList,
  DeskDecision,
  DeskRequestList,
  DeskSignInOpened,
  DeskSignInStatus,
  DesktopChallengeIssued,
  DesktopQuickSession,
  DesktopRevoked,
  DeskRequestWithdrawn,
  Device,
  DeviceRegistered,
  DeviceRevoked,
  Localities,
  Me,
  Member,
  RegisteredMember,
  MemberPhotoEntry,
  MyColoursResponseSchema,
  ObservancesResponseSchema,
  Notification,
  NotificationRead,
  Package,
  PriceEntry,
  PriceList,
  PurchaseHistory,
  MonthlyReport,
  Ok,
  OkList,
  OverlapConflict as OverlapConflictSchema,
  PreparedReminder,
  MyDetailsResult,
  Preferences,
  Provider,
  Problem,
  ConsultantAssignment,
  ReassignResult,
  RecoveryStarted,
  SessionsRevoked,
  SignInCodeIssued,
  SignInCompleted,
  SeriesList,
  SeriesWriteResult,
  FutureAppointmentsCount,
  StaffCard,
  StaffList,
  StaffRow,
  TeamMember,
  Tour,
  TourGiver,
  UploadResult,
  type AdmissionCheckBody,
  type AppointmentListQuery,
  type AppointmentSearchQuery,
  type BookBody,
  type CancelTourBody,
  type CreateTourBody,
  type EditTourGuestBody,
  type MarkTourBody,
  type MoveTourBody,
  type CancelBody,
  type ChangeSeriesBody,
  type ColourKeyWire,
  type CreatePackageBody,
  type ApproveCreditRequestBody,
  type CreateSeriesBody,
  type CreditRequestListQuery,
  ImportBatch,
  ImportBatchList,
  type ImportApprovalBody,
  type ImportBatchListQuery,
  type FreeWorkoutBody,
  type CreatePriceBody,
  type UpdatePriceBody,
  type RetirePriceBody,
  type CreateStaffBody,
  type StaffRolesBody,
  type SetStaffAccessBody,
  type MonthlyQuery,
  type FreeWorkoutRequestBody,
  type RejectCreditRequestBody,
  type WithdrawCreditRequestBody,
  type DurationBody,
  type ExtendExpiryBody,
  type LinkCoupleBody,
  type MoveBody,
  type ReassignBody,
  type ActivityBody,
  type MembershipExpiryBody,
  type RegisterMemberBody,
  type UpdateClientNumberBody,
  type UpdateMemberDetailsBody,
  type UpdateMemberNamesBody,
  type UpdateStaffDetailsBody,
  type UpdateStaffNamesBody,
  type ReassignConsultantBody,
  type StandingSeries,
  type StopSeriesBody,
  type UnlinkCoupleBody,
  type OverlapConflict,
  type BranchGalleryBody,
  type BranchInfoBody,
  type BranchLocationBody,
  type CardBody,
  type CertificateBody,
  type CertificateDeleteBody,
  type CertificatePatchBody,
  type DeskApproveBody,
  type DeskSignInBody,
  type RecoveryBody,
  type RevokeSessionsBody,
  type SignInCodeBody,
  type SignInVerifyBody,
  type ActivityQuery,
  type InboxQuery,
  type PreferencesBody,
  type RegisterDeviceBody,
  type RevokeDeviceBody,
  type ProblemCode,
  type SignoutBody,
  type MyContactBody,
  type MyDetailsBody,
  type UploadBody,
  type VisibilityBody,
} from '@omni/api-contract';
import { newIdempotencyKey as defaultKey } from './idempotency.js';

export type ActingRole = 'member' | 'trainer' | 'consultant' | 'receptionist' | 'manager' | 'vice_manager' | 'fitness_manager' | 'area_manager' | 'chain_admin';

export interface ApiClientOptions {
  baseUrl: string;
  getAccessToken: () => Promise<string | null>;
  fetch?: typeof fetch;
  newIdempotencyKey?: () => string;
  /**
   * Called with every ApiProblem just before it is thrown, so the app can react to a session that ended (for
   * example UNAUTHENTICATED) from any call without each caller handling it. A throwing hook is ignored.
   */
  onProblem?: (problem: ApiProblem) => void;
  /**
   * Gives up on a request that has not fully answered after this long. A stalled connection never ends on its own
   * on Android. Keep it well above the server's 2.5 s code-issue response floor. Default 30000.
   */
  timeoutMs?: number;
}

export interface Mutation {
  idempotencyKey?: string;
}

const conflictsOf = (raw: unknown[]): OverlapConflict[] =>
  raw.flatMap((c) => {
    const r = OverlapConflictSchema.safeParse(c);
    return r.success ? [r.data] : [];
  });

export class ApiProblem extends Error {
  status: number;
  code: ProblemCode;
  retryAfterSeconds?: number;
  fieldErrors: { field: string; message: string }[];
  requestId?: string;
  /** MEMBER_OVERLAP_CONFIRMATION_REQUIRED: the clashing appointments the staff actor may see. */
  conflicts: OverlapConflict[];
  /** MEMBER_OVERLAP_CONFIRMATION_REQUIRED: send back as overlap_confirmation to book anyway. */
  overlapConfirmation?: string;
  /** VERSION_CONFLICT: the stored version. */
  currentVersion?: number;
  /** CONSULTANT_CONFIRMATION_REQUIRED: the member's assigned consultant; book again with other_consultant_confirmed to go on. */
  assignedConsultant?: { staff_id: string; display_name: string };
  /** PIN_INVALID: wrong PIN tries left before the PIN locks (0: it is locked now). */
  attemptsLeft?: number;
  /** SLOT_UNAVAILABLE on a tour: the giver's first free start that day (an instant), or null when none is free. */
  nextFreeStartsAt?: string | null;
  /** CLIENT_MOVE_CONFIRMATION_REQUIRED (D500): the live client whose card the write would hide; send the write again with move_client to go on. */
  client?: { member_id: string; name: string; workouts_left: number };
  constructor(init: {
    status: number;
    code: string;
    message: string;
    retryAfterSeconds?: number;
    fieldErrors?: { field: string; message: string }[];
    requestId?: string;
    conflicts?: OverlapConflict[];
    overlapConfirmation?: string;
    currentVersion?: number;
    assignedConsultant?: { staff_id: string; display_name: string };
    attemptsLeft?: number;
    nextFreeStartsAt?: string | null;
    client?: { member_id: string; name: string; workouts_left: number };
  }) {
    super(init.message);
    this.name = 'ApiProblem';
    this.status = init.status;
    this.code = init.code as ProblemCode;
    if (init.retryAfterSeconds !== undefined) this.retryAfterSeconds = init.retryAfterSeconds;
    this.fieldErrors = init.fieldErrors ?? [];
    if (init.requestId !== undefined) this.requestId = init.requestId;
    this.conflicts = init.conflicts ?? [];
    if (init.overlapConfirmation !== undefined) this.overlapConfirmation = init.overlapConfirmation;
    if (init.currentVersion !== undefined) this.currentVersion = init.currentVersion;
    if (init.assignedConsultant !== undefined) this.assignedConsultant = init.assignedConsultant;
    if (init.attemptsLeft !== undefined) this.attemptsLeft = init.attemptsLeft;
    if (init.nextFreeStartsAt !== undefined) this.nextFreeStartsAt = init.nextFreeStartsAt;
    if (init.client !== undefined) this.client = init.client;
  }
}

/** fetch threw or timed out; safe to retry with the same idempotency key. */
export class ApiNetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApiNetworkError';
  }
}

interface CallOpts {
  body?: unknown;
  mutation?: Mutation | undefined;
  role?: ActingRole;
  mutating?: boolean;
  query?: string;
  /** Sends no authorization header, even when getAccessToken has a token (the desktop device-token routes). */
  public?: boolean;
}

export function createApiClient(o: ApiClientOptions) {
  const base = o.baseUrl.replace(/\/+$/, '');
  const doFetch = o.fetch ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a));
  const makeKey = o.newIdempotencyKey ?? defaultKey;
  const timeoutMs = o.timeoutMs ?? 30_000;

  const problem = (init: ConstructorParameters<typeof ApiProblem>[0]): ApiProblem => {
    const p = new ApiProblem(init);
    try {
      o.onProblem?.(p);
    } catch {
      // The caller still gets the problem itself.
    }
    return p;
  };

  async function call(method: string, path: string, schema: z.ZodType, opts: CallOpts = {}): Promise<unknown> {
    const route = `${method} /api/v1${path}`;
    const headers: Record<string, string> = { accept: 'application/json' };
    const token = opts.public === true ? null : await o.getAccessToken();
    if (token) headers.authorization = `Bearer ${token}`;
    if (opts.role) headers['x-acting-role'] = opts.role;
    if (opts.mutating) headers['idempotency-key'] = opts.mutation?.idempotencyKey ?? makeKey();
    const init: RequestInit = { method, headers };
    if (opts.body !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    // One timer covers the whole exchange, body included; every exit below goes through the finally.
    const controller = new AbortController();
    init.signal = controller.signal;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let payload: unknown;
    let res: Response;
    try {
      try {
        res = await doFetch(`${base}/api/v1${path}${opts.query ?? ''}`, init);
      } catch {
        // The cause is dropped on purpose: it must not carry request details.
        throw new ApiNetworkError(`${controller.signal.aborted ? 'Timeout' : 'Network failure'} on ${route}`);
      }
      try {
        payload = await res.json();
      } catch {
        if (controller.signal.aborted) throw new ApiNetworkError(`Timeout on ${route}`);
        payload = undefined;
      }
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      const p = Problem.safeParse(payload);
      if (p.success) {
        // Not in the Problem schema (PIN problems only), so read from the payload and kept only when it is a number.
        const attemptsLeft = (payload as { attempts_left?: unknown }).attempts_left;
        throw problem({
          ...(typeof attemptsLeft === 'number' && { attemptsLeft }),
          status: res.status,
          code: p.data.code,
          message: `${route} failed: ${p.data.code}`,
          ...(p.data.retry_after_seconds !== undefined && { retryAfterSeconds: p.data.retry_after_seconds }),
          fieldErrors: p.data.field_errors ?? [],
          requestId: p.data.request_id,
          ...(p.data.conflicts !== undefined && { conflicts: conflictsOf(p.data.conflicts) }),
          ...(p.data.overlap_confirmation !== undefined && { overlapConfirmation: p.data.overlap_confirmation }),
          ...(p.data.current_version !== undefined && { currentVersion: p.data.current_version }),
          ...(p.data.assigned_consultant !== undefined && { assignedConsultant: p.data.assigned_consultant }),
          ...(p.data.details?.next_free_starts_at !== undefined && { nextFreeStartsAt: p.data.details.next_free_starts_at }),
          ...(p.data.client !== undefined && { client: p.data.client }),
        });
      }
      throw problem({
        status: res.status,
        code: 'TEMPORARILY_UNAVAILABLE',
        message: `${route} failed with status ${res.status}`,
      });
    }
    const parsed = schema.safeParse(payload);
    if (!parsed.success) throw new Error(`Contract drift: ${route} returned a body that does not match its schema`);
    return parsed.data;
  }

  const one = async <S extends z.ZodType>(
    method: string,
    path: string,
    schema: S,
    opts?: CallOpts,
  ): Promise<z.output<S>> => ((await call(method, path, Ok(schema), opts)) as { data: z.output<S> }).data;

  const post = <S extends z.ZodType>(path: string, schema: S, body: unknown, m?: Mutation, role?: ActingRole) =>
    one('POST', path, schema, { body, mutation: m, mutating: true, ...(role && { role }) });

  const inboxPath = (b: string, rest: string) => `/branches/${encodeURIComponent(b)}/me/notifications${rest}`;
  const e = encodeURIComponent;
  const cardPath = (b: string, s: string, rest = '') => `/branches/${e(b)}/staff/${e(s)}/card${rest}`;
  const infoPath = (b: string, rest = '') => `/branches/${e(b)}/branch-info${rest}`;
  const write = <S extends z.ZodType>(method: string, path: string, schema: S, body: unknown, role: ActingRole, m?: Mutation) =>
    one(method, path, schema, { body, mutation: m, mutating: true, role });
  const tourPath = (b: string, id: string, rest = '') => `/branches/${e(b)}/tours/${e(id)}${rest}`;
  const apptPath = (b: string, id: string, rest = '') => `/branches/${e(b)}/appointments/${e(id)}${rest}`;
  const seriesPath = (b: string, profile: string, rest = '') => `/branches/${e(b)}/providers/${e(profile)}/standing-series${rest}`;
  /** `?a=1&b=2` from the defined values of q, or an empty string. */
  const qs = (q?: object): string => {
    const entries = Object.entries(q ?? {})
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, String(v)] as [string, string]);
    const out = new URLSearchParams(entries).toString();
    return out ? `?${out}` : '';
  };
  /** Reads a cursor-paged list to its end, 100 per page. */
  async function allPages<S extends z.ZodType>(path: string, item: S, role: ActingRole, q: object): Promise<z.output<S>[]> {
    const out: z.output<S>[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = (await call('GET', path, OkList(item), {
        role,
        query: qs({ ...q, limit: 100, ...(cursor !== undefined && { cursor }) }),
      })) as OkList<z.output<S>>;
      out.push(...page.data);
      if (!page.page.has_more || page.page.next_cursor === null) return out;
      cursor = page.page.next_cursor;
    }
  }
  const CardOnly = z.object({ card: StaffCard });
  const BranchOnly = z.object({ branch: BranchInfo });

  return {
    authConfiguration: () => one('GET', '/auth/configuration', AuthConfiguration),
    me: () => one('GET', '/me', Me),
    // Personal appointment colours (plan 22): the caller's own, last-write-wins, so no idempotency key. null clears.
    myColours: () => one('GET', '/me/colours', MyColoursResponseSchema),
    // The government's list of Israeli localities for the staff home address (D507): global, no idempotency key.
    localities: () => one('GET', '/localities', Localities),
    // Israeli holidays and memorial days for a civil-date range (plan 22, D212): display only, every signed-in role.
    observances: (from: string, to: string) => one('GET', '/observances', ObservancesResponseSchema, { query: qs({ from, to }) }),
    setTypeColour: async (typeId: string, key: ColourKeyWire | null): Promise<void> => {
      await call('PUT', `/me/colours/types/${encodeURIComponent(typeId)}`, z.unknown(), { body: { colour_key: key } });
    },
    setAppointmentColour: async (appointmentId: string, key: ColourKeyWire | null): Promise<void> => {
      await call('PUT', `/appointments/${encodeURIComponent(appointmentId)}/my-colour`, z.unknown(), { body: { colour_key: key } });
    },
    // A trainer's private colours (D469): acting-role header, last write wins, so no idempotency key. null clears.
    setMemberColour: async (branchId: string, memberId: string, key: ColourKeyWire | null, role: ActingRole): Promise<void> => {
      await call('PUT', `/branches/${e(branchId)}/members/${e(memberId)}/my-colour`, z.unknown(), { body: { colour_key: key }, role });
    },
    setCoupleColour: async (branchId: string, coupleId: string, key: ColourKeyWire | null, role: ActingRole): Promise<void> => {
      await call('PUT', `/branches/${e(branchId)}/couples/${e(coupleId)}/my-colour`, z.unknown(), { body: { colour_key: key }, role });
    },
    // The first-sign-in details form (D464): the whole form at once, against the account version.
    putMyDetails: (b: MyDetailsBody, m?: Mutation) =>
      one('PUT', '/me/details', MyDetailsResult, { body: b, mutation: m, mutating: true }),
    patchMyDetails: (b: MyContactBody, m?: Mutation) =>
      one('PATCH', '/me/details', MyDetailsResult, { body: b, mutation: m, mutating: true }),
    patchPreferences: (b: PreferencesBody, m?: Mutation) =>
      one('PATCH', '/me/preferences', Preferences, { body: b, mutation: m, mutating: true }),
    signOut: async (b?: SignoutBody, m?: Mutation): Promise<void> => {
      await call('POST', '/auth/signout', z.unknown(), { body: b ?? {}, mutation: m, mutating: true });
    },
    // Desktop quick sign-in (plan 23). Public: no authorization header; the device token in the body is the credential,
    // and none of these is recorded for idempotency.
    desktopQuickStart: (deviceToken: string, locale: 'he' | 'en') =>
      one('POST', '/auth/desktop/quick-challenges', DesktopChallengeIssued, {
        body: { device_token: deviceToken, locale },
        public: true,
      }),
    desktopQuickSession: (deviceToken: string, challengeId: string, code: string) =>
      one('POST', '/auth/desktop/quick-sessions', DesktopQuickSession, {
        body: { device_token: deviceToken, challenge_id: challengeId, code },
        public: true,
      }),
    desktopRevokeDevice: (deviceToken: string) =>
      one('POST', '/auth/desktop/devices/revoke', DesktopRevoked, { body: { device_token: deviceToken }, public: true }),
    // Phone sign-in (P1). The public calls send no authorization header; the sign-in code request carries the
    // Idempotency-Key that makes a retry return the same challenge, the others record nothing for idempotency.
    signInStartCode: (b: SignInCodeBody, m?: Mutation) =>
      one('POST', '/auth/sign-in/codes', SignInCodeIssued, { body: b, mutation: m, mutating: true, public: true }),
    signInVerify: (id: string, b: SignInVerifyBody) =>
      one('POST', `/auth/sign-in/codes/${encodeURIComponent(id)}/verify`, SignInCompleted, { body: b, public: true }),
    deskSignInOpen: (b: DeskSignInBody) => one('POST', '/auth/desk-sign-in', DeskSignInOpened, { body: b, public: true }),
    deskSignInStatus: (pickupToken: string) =>
      one('POST', '/auth/desk-sign-in/status', DeskSignInStatus, { body: { pickup_token: pickupToken }, public: true }),
    deskSignInWithdraw: (pickupToken: string) =>
      one('POST', '/auth/desk-sign-in/withdraw', DeskRequestWithdrawn, { body: { pickup_token: pickupToken }, public: true }),
    desktopPinSession: (deviceToken: string, pin: string) =>
      one('POST', '/auth/desktop/pin-sessions', DesktopQuickSession, { body: { device_token: deviceToken, pin }, public: true }),
    desktopSetPin: async (pin: string, m?: Mutation): Promise<void> => {
      await call('PUT', '/auth/desktop/pin', z.unknown(), { body: { pin }, mutation: m, mutating: true });
    },
    desktopChangePin: async (currentPin: string, pin: string, m?: Mutation): Promise<void> => {
      await call('POST', '/auth/desktop/pin/change', z.unknown(), { body: { current_pin: currentPin, pin }, mutation: m, mutating: true });
    },
    revokeStaffSessions: (branchId: string, staffId: string, b: RevokeSessionsBody, role: ActingRole, m?: Mutation) =>
      post(`/branches/${encodeURIComponent(branchId)}/staff/${encodeURIComponent(staffId)}/sessions/revoke`, SessionsRevoked, b, m, role),
    revokeMemberSessions: (branchId: string, memberId: string, b: RevokeSessionsBody, role: ActingRole, m?: Mutation) =>
      post(`/branches/${encodeURIComponent(branchId)}/members/${encodeURIComponent(memberId)}/sessions/revoke`, SessionsRevoked, b, m, role),
    recoverAccount: (branchId: string, b: RecoveryBody, role: ActingRole, m?: Mutation) =>
      post(`/branches/${encodeURIComponent(branchId)}/recoveries`, RecoveryStarted, b, m, role),
    checkAdmission: (b: AdmissionCheckBody, m?: Mutation) => post('/me/admission-checks', AdmissionResult, b, m),
    listDeskRequests: (branchId: string, role: ActingRole) =>
      one('GET', `/branches/${encodeURIComponent(branchId)}/desk-verifications`, DeskRequestList, { role }),
    approveDeskRequest: (branchId: string, id: string, b: DeskApproveBody, role: ActingRole, m?: Mutation) =>
      post(
        `/branches/${encodeURIComponent(branchId)}/desk-verifications/${encodeURIComponent(id)}/approve`,
        DeskDecision,
        b,
        m,
        role,
      ),
    declineDeskRequest: (branchId: string, id: string, role: ActingRole, m?: Mutation) =>
      post(
        `/branches/${encodeURIComponent(branchId)}/desk-verifications/${encodeURIComponent(id)}/decline`,
        DeskDecision,
        {},
        m,
        role,
      ),
    notifications: async (branchId: string, role: ActingRole, q?: InboxQuery): Promise<OkList<Notification>> => {
      const entries = Object.entries(q ?? {}).filter(([, v]) => v !== undefined) as [string, string][];
      const qs = new URLSearchParams(entries).toString();
      return (await call('GET', inboxPath(branchId, ''), OkList(Notification), {
        role,
        query: qs ? `?${qs}` : '',
      })) as OkList<Notification>;
    },
    notification: (branchId: string, role: ActingRole, id: string) =>
      one('GET', inboxPath(branchId, `/${encodeURIComponent(id)}`), Notification, { role }),
    markNotificationRead: (branchId: string, role: ActingRole, id: string, m?: Mutation) =>
      post(inboxPath(branchId, `/${encodeURIComponent(id)}/read`), NotificationRead, undefined, m, role),
    // The Activity feed: notices and credit requests in one list, and the count of rows that need the reader (S17, D529).
    activity: async (branchId: string, role: ActingRole, q?: ActivityQuery): Promise<OkList<ActivityItem>> =>
      (await call('GET', `/branches/${e(branchId)}/me/activity`, OkList(ActivityItem), { role, query: qs(q) })) as OkList<ActivityItem>,
    activityCount: (branchId: string, role: ActingRole) =>
      one('GET', `/branches/${e(branchId)}/me/activity/count`, ActivityCount, { role }),

    // Device push tokens (plan 4; plan 26 adds transport fcm). The token is a secret: it is sent once and never returned.
    registerDevice: (installationId: string, b: RegisterDeviceBody, m?: Mutation) =>
      one('PUT', `/me/devices/${e(installationId)}/push-token`, DeviceRegistered, { body: b, mutation: m, mutating: true }),
    devices: async (): Promise<Device[]> => ((await call('GET', '/me/devices', OkList(Device))) as OkList<Device>).data,
    revokeDevice: (id: string, b: RevokeDeviceBody, m?: Mutation) =>
      one('POST', `/me/devices/${e(id)}/revoke`, DeviceRevoked, { body: b, mutation: m, mutating: true }),

    // Staff cards, the team list and the branch page (plan 16 routes; plan 17 screens). Each unwraps its envelope.
    // The branch page is readable before sign-in, so publicBranch sends no acting role.
    publicBranch: async (branchId: string): Promise<BranchInfo> =>
      (await one('GET', `/public/branches/${e(branchId)}`, BranchOnly)).branch,
    team: async (branchId: string, role: ActingRole): Promise<TeamMember[]> =>
      ((await call('GET', `/branches/${e(branchId)}/team`, OkList(TeamMember), { role })) as OkList<TeamMember>).data,
    card: async (branchId: string, staffId: string, role: ActingRole): Promise<StaffCard> =>
      (await one('GET', cardPath(branchId, staffId), CardOnly, { role })).card,
    myCard: async (branchId: string, role: ActingRole): Promise<StaffCard> =>
      (await one('GET', `/branches/${e(branchId)}/me/card`, CardOnly, { role })).card,
    saveCard: async (branchId: string, staffId: string, b: CardBody, role: ActingRole, m?: Mutation): Promise<StaffCard> =>
      (await write('PATCH', cardPath(branchId, staffId), CardOnly, b, role, m)).card,
    addCertificate: async (
      branchId: string,
      staffId: string,
      b: CertificateBody,
      role: ActingRole,
      m?: Mutation,
    ): Promise<{ certificate: Certificate; card: StaffCard }> =>
      write('POST', cardPath(branchId, staffId, '/certificates'), z.object({ certificate: Certificate, card: StaffCard }), b, role, m),
    patchCertificate: async (
      branchId: string,
      staffId: string,
      certificateId: string,
      b: CertificatePatchBody,
      role: ActingRole,
      m?: Mutation,
    ): Promise<StaffCard> =>
      (await write('PATCH', cardPath(branchId, staffId, `/certificates/${e(certificateId)}`), CardOnly, b, role, m)).card,
    removeCertificate: async (
      branchId: string,
      staffId: string,
      certificateId: string,
      b: CertificateDeleteBody,
      role: ActingRole,
      m?: Mutation,
    ): Promise<StaffCard> =>
      (await write('POST', cardPath(branchId, staffId, `/certificates/${e(certificateId)}/remove`), CardOnly, b, role, m)).card,
    setVisibility: async (branchId: string, staffId: string, b: VisibilityBody, role: ActingRole, m?: Mutation): Promise<StaffCard> =>
      (await write('POST', cardPath(branchId, staffId, '/visibility'), CardOnly, b, role, m)).card,
    reserveUpload: (branchId: string, b: UploadBody, role: ActingRole, m?: Mutation): Promise<UploadResult> =>
      write('POST', `/branches/${e(branchId)}/media-uploads`, UploadResult, b, role, m),
    saveBranchInfo: async (branchId: string, b: BranchInfoBody, role: ActingRole, m?: Mutation): Promise<BranchInfo> =>
      (await write('PUT', infoPath(branchId), BranchOnly, b, role, m)).branch,
    saveBranchLocation: async (branchId: string, b: BranchLocationBody, role: ActingRole, m?: Mutation): Promise<BranchInfo> =>
      (await write('PUT', infoPath(branchId, '/location'), BranchOnly, b, role, m)).branch,
    saveBranchGallery: async (branchId: string, b: BranchGalleryBody, role: ActingRole, m?: Mutation): Promise<BranchInfo> =>
      (await write('PUT', infoPath(branchId, '/gallery'), BranchOnly, b, role, m)).branch,

    // Appointments, types, providers, availability and members (plan 18). Reads unwrap their envelope; lists the screens
    // need whole follow next_cursor to the end.
    appointmentTypes: (branchId: string, role: ActingRole): Promise<AppointmentType[]> =>
      allPages(`/branches/${e(branchId)}/appointment-types`, AppointmentType, role, {}),
    providers: async (
      branchId: string,
      role: ActingRole,
      q?: { kind?: string; appointment_type_id?: string; member_id?: string },
    ): Promise<Provider[]> =>
      ((await call('GET', `/branches/${e(branchId)}/providers`, OkList(Provider), { role, query: qs(q) })) as OkList<Provider>).data,
    availability: (
      branchId: string,
      role: ActingRole,
      q: { provider_staff_id: string; appointment_type_id: string; from: string; to: string; member_id?: string; duration_minutes?: number; exclude_appointment_id?: string },
    ): Promise<Availability> => one('GET', `/branches/${e(branchId)}/availability`, Availability, { role, query: qs(q) }),
    appointments: async (branchId: string, role: ActingRole, q?: AppointmentListQuery): Promise<OkList<Appointment>> =>
      (await call('GET', `/branches/${e(branchId)}/appointments`, OkList(Appointment), { role, query: qs(q) })) as OkList<Appointment>,
    // S31 (D538, D539): one page of the search, upcoming hits first; the caller follows page.next_cursor for more.
    searchAppointments: async (branchId: string, role: ActingRole, q: AppointmentSearchQuery): Promise<OkList<AppointmentSearchHit>> =>
      (await call('GET', `/branches/${e(branchId)}/appointment-search`, OkList(AppointmentSearchHit), { role, query: qs(q) })) as OkList<AppointmentSearchHit>,
    calendar: (branchId: string, role: ActingRole, q: { from: string; to: string; provider_staff_id?: string }): Promise<Appointment[]> =>
      allPages(`/branches/${e(branchId)}/calendar`, Appointment, role, q),
    appointmentsInRange: (
      branchId: string,
      role: ActingRole,
      q: { from: string; to: string; provider_staff_id?: string },
    ): Promise<Appointment[]> =>
      allPages(`/branches/${e(branchId)}/appointments`, Appointment, role, { ...q, view: 'all', status: 'confirmed' }),
    // Receptionist tours (D382, D396-D404): the whole range in one read, following the cursor.
    tours: (branchId: string, role: ActingRole, q: { from: string; to: string; giver_staff_id?: string }): Promise<Tour[]> =>
      allPages(`/branches/${e(branchId)}/tours`, Tour, role, q),
    tour: (branchId: string, id: string, role: ActingRole): Promise<Tour> => one('GET', tourPath(branchId, id), Tour, { role }),
    tourGivers: (branchId: string, role: ActingRole, q?: { starts_at?: string; tour_id?: string }): Promise<TourGiver[]> =>
      one('GET', `/branches/${e(branchId)}/tour-givers`, z.array(TourGiver), { role, query: qs(q) }),
    bookTour: (branchId: string, b: CreateTourBody, role: ActingRole, m?: Mutation): Promise<Tour> =>
      write('POST', `/branches/${e(branchId)}/tours`, Tour, b, role, m),
    moveTour: (branchId: string, id: string, b: MoveTourBody, role: ActingRole, m?: Mutation): Promise<Tour> =>
      write('POST', tourPath(branchId, id, '/move'), Tour, b, role, m),
    cancelTour: (branchId: string, id: string, b: CancelTourBody, role: ActingRole, m?: Mutation): Promise<Tour> =>
      write('POST', tourPath(branchId, id, '/cancel'), Tour, b, role, m),
    editTourGuest: (branchId: string, id: string, b: EditTourGuestBody, role: ActingRole, m?: Mutation): Promise<Tour> =>
      write('POST', tourPath(branchId, id, '/guest'), Tour, b, role, m),
    markTour: (branchId: string, id: string, b: MarkTourBody, role: ActingRole, m?: Mutation): Promise<Tour> =>
      write('POST', tourPath(branchId, id, '/marks'), Tour, b, role, m),
    preparedTourWhatsapp: (branchId: string, id: string, role: ActingRole, q?: { language?: string }): Promise<PreparedReminder> =>
      one('GET', tourPath(branchId, id, '/prepared-whatsapp'), PreparedReminder, { role, query: qs(q) }),
    appointment: (branchId: string, id: string, role: ActingRole): Promise<Appointment> =>
      one('GET', apptPath(branchId, id), Appointment, { role }),
    appointmentContact: (branchId: string, id: string, role: ActingRole): Promise<AppointmentContact> =>
      one('GET', apptPath(branchId, id, '/contact'), AppointmentContact, { role }),
    preparedReminder: (
      branchId: string,
      id: string,
      role: ActingRole,
      q?: { language?: string; member_id?: string },
    ): Promise<PreparedReminder> =>
      one('GET', apptPath(branchId, id, '/prepared-whatsapp-reminder'), PreparedReminder, { role, query: qs(q) }),
    members: async (
      branchId: string,
      role: ActingRole,
      q?: { search?: string; assigned_trainer_id?: string; phone_e164?: string; active?: boolean; with_workouts?: boolean; limit?: number; cursor?: string },
    ): Promise<OkList<Member>> =>
      (await call('GET', `/branches/${e(branchId)}/members`, OkList(Member), { role, query: qs(q) })) as OkList<Member>,
    /** D471: the photos of up to 50 members the viewer can see, as one comma list; a member without a photo has no entry. */
    memberPhotos: async (branchId: string, ids: string[], role: ActingRole): Promise<OkList<MemberPhotoEntry>> =>
      (await call('GET', `/branches/${e(branchId)}/members/photos`, OkList(MemberPhotoEntry), { role, query: qs({ ids: ids.join(',') }) })) as OkList<MemberPhotoEntry>,
    member: (branchId: string, id: string, role: ActingRole): Promise<Member> =>
      one('GET', `/branches/${e(branchId)}/members/${e(id)}`, Member, { role }),
    // Member administration (plan 38, D345): register, correct the client number, activity and membership expiry.
    registerMember: (branchId: string, b: RegisterMemberBody, role: ActingRole, m?: Mutation): Promise<RegisteredMember> =>
      write('POST', `/branches/${e(branchId)}/members`, RegisteredMember, b, role, m),
    updateClientNumber: (branchId: string, memberId: string, b: UpdateClientNumberBody, role: ActingRole, m?: Mutation): Promise<Member> =>
      write('PATCH', `/branches/${e(branchId)}/members/${e(memberId)}/client-number`, Member, b, role, m),
    updateMemberNames: (branchId: string, memberId: string, b: UpdateMemberNamesBody, role: ActingRole, m?: Mutation): Promise<Member> =>
      write('PATCH', `/branches/${e(branchId)}/members/${e(memberId)}/names`, Member, b, role, m),
    updateMemberDetails: (branchId: string, memberId: string, b: UpdateMemberDetailsBody, role: ActingRole, m?: Mutation): Promise<Member> =>
      write('PATCH', `/branches/${e(branchId)}/members/${e(memberId)}/details`, Member, b, role, m),
    setMemberActivity: (branchId: string, memberId: string, b: ActivityBody, role: ActingRole, m?: Mutation): Promise<Member> =>
      write('POST', `/branches/${e(branchId)}/members/${e(memberId)}/activity`, Member, b, role, m),
    setMembershipExpiry: (branchId: string, memberId: string, b: MembershipExpiryBody, role: ActingRole, m?: Mutation): Promise<Member> =>
      write('POST', `/branches/${e(branchId)}/members/${e(memberId)}/membership-expiry`, Member, b, role, m),
    book: (branchId: string, b: BookBody, role: ActingRole, m?: Mutation): Promise<Appointment> =>
      write('POST', `/branches/${e(branchId)}/appointments`, Appointment, b, role, m),
    moveAppointment: (branchId: string, id: string, b: MoveBody, role: ActingRole, m?: Mutation): Promise<Appointment> =>
      write('POST', apptPath(branchId, id, '/move'), Appointment, b, role, m),
    cancelAppointment: (branchId: string, id: string, b: CancelBody, role: ActingRole, m?: Mutation): Promise<Appointment> =>
      write('POST', apptPath(branchId, id, '/cancel'), Appointment, b, role, m),

    // Duration, couples, trainer reassignment and standing weekly times (plan 19).
    changeDuration: (branchId: string, id: string, b: DurationBody, role: ActingRole, m?: Mutation): Promise<Appointment> =>
      write('PATCH', apptPath(branchId, id, '/duration'), Appointment, b, role, m),
    couple: (branchId: string, coupleId: string, role: ActingRole): Promise<Couple> =>
      one('GET', `/branches/${e(branchId)}/couples/${e(coupleId)}`, Couple, { role }),
    // Staff link two members directly (plan 33, D315).
    linkCouple: (branchId: string, b: LinkCoupleBody, role: ActingRole, m?: Mutation): Promise<CoupleResult> =>
      write('POST', `/branches/${e(branchId)}/couples`, CoupleResult, b, role, m),
    unlinkCouple: (branchId: string, coupleId: string, b: UnlinkCoupleBody, role: ActingRole, m?: Mutation): Promise<CoupleResult> =>
      write('POST', `/branches/${e(branchId)}/couples/${e(coupleId)}/unlink`, CoupleResult, b, role, m),
    // Packages (plan 14, plan 21): every package of the member, newest first; a counselling entry may come from a receptionist.
    priceList: (branchId: string, role: ActingRole): Promise<PriceList> =>
      one('GET', `/branches/${e(branchId)}/price-list`, PriceList, { role }),
    listPackages: (branchId: string, memberId: string, role: ActingRole): Promise<Package[]> =>
      allPages(`/branches/${e(branchId)}/members/${e(memberId)}/packages`, Package, role, {}),
    createPackage: (branchId: string, memberId: string, b: CreatePackageBody, role: ActingRole, m?: Mutation): Promise<CreatePackageResult> =>
      write('POST', `/branches/${e(branchId)}/members/${e(memberId)}/packages`, CreatePackageResult, b, role, m),
    extendPackageExpiry: (
      branchId: string,
      memberId: string,
      packageId: string,
      b: ExtendExpiryBody,
      role: ActingRole,
      m?: Mutation,
    ): Promise<Package> =>
      write('POST', `/branches/${e(branchId)}/members/${e(memberId)}/packages/${e(packageId)}/extend-expiry`, Package, b, role, m),
    reassignTrainer: (branchId: string, memberId: string, b: ReassignBody, role: ActingRole, m?: Mutation): Promise<ReassignResult> =>
      write('POST', `/branches/${e(branchId)}/members/${e(memberId)}/trainer-assignments`, ReassignResult, b, role, m),
    consultantAssignments: (branchId: string, memberId: string, role: ActingRole): Promise<ConsultantAssignment[]> =>
      allPages(`/branches/${e(branchId)}/members/${e(memberId)}/consultant-assignments`, ConsultantAssignment, role, {}),
    reassignConsultant: (
      branchId: string,
      memberId: string,
      b: ReassignConsultantBody,
      role: ActingRole,
      m?: Mutation,
    ): Promise<Member> =>
      write('POST', `/branches/${e(branchId)}/members/${e(memberId)}/consultant-assignments`, Member, b, role, m),
    standingSeries: async (branchId: string, profileId: string, role: ActingRole): Promise<StandingSeries[]> =>
      (await one('GET', seriesPath(branchId, profileId), SeriesList, { role })).series,
    createSeries: (branchId: string, profileId: string, b: CreateSeriesBody, role: ActingRole, m?: Mutation): Promise<SeriesWriteResult> =>
      write('POST', seriesPath(branchId, profileId), SeriesWriteResult, b, role, m),
    changeSeries: (
      branchId: string,
      profileId: string,
      seriesId: string,
      b: ChangeSeriesBody,
      role: ActingRole,
      m?: Mutation,
    ): Promise<SeriesWriteResult> => write('PUT', seriesPath(branchId, profileId, `/${e(seriesId)}`), SeriesWriteResult, b, role, m),
    stopSeries: (
      branchId: string,
      profileId: string,
      seriesId: string,
      b: StopSeriesBody,
      role: ActingRole,
      m?: Mutation,
    ): Promise<SeriesWriteResult> => write('POST', seriesPath(branchId, profileId, `/${e(seriesId)}/stop`), SeriesWriteResult, b, role, m),
    // Credit requests and free workouts (plan 34)
    creditRequests: async (branchId: string, role: ActingRole, q?: CreditRequestListQuery): Promise<CreditRequest[]> =>
      (await one('GET', `/branches/${e(branchId)}/credit-requests${qs(q)}`, CreditRequestList, { role })).requests,
    creditRequest: (branchId: string, id: string, role: ActingRole): Promise<CreditRequest> =>
      one('GET', `/branches/${e(branchId)}/credit-requests/${e(id)}`, CreditRequest, { role }),
    approveCreditRequest: (branchId: string, id: string, b: ApproveCreditRequestBody, role: ActingRole, m?: Mutation): Promise<CreditRequest> =>
      write('POST', `/branches/${e(branchId)}/credit-requests/${e(id)}/approve`, CreditRequest, b, role, m),
    rejectCreditRequest: (branchId: string, id: string, b: RejectCreditRequestBody, role: ActingRole, m?: Mutation): Promise<CreditRequest> =>
      write('POST', `/branches/${e(branchId)}/credit-requests/${e(id)}/reject`, CreditRequest, b, role, m),
    withdrawCreditRequest: (branchId: string, id: string, b: WithdrawCreditRequestBody, role: ActingRole, m?: Mutation): Promise<CreditRequest> =>
      write('POST', `/branches/${e(branchId)}/credit-requests/${e(id)}/withdraw`, CreditRequest, b, role, m),
    importBatches: async (branchId: string, role: ActingRole, q?: ImportBatchListQuery): Promise<ImportBatch[]> =>
      (await one('GET', `/branches/${e(branchId)}/import-batches${qs(q)}`, ImportBatchList, { role })).batches,
    importBatch: (branchId: string, id: string, role: ActingRole): Promise<ImportBatch> =>
      one('GET', `/branches/${e(branchId)}/import-batches/${e(id)}`, ImportBatch, { role }),
    approveImport: (branchId: string, id: string, b: ImportApprovalBody, role: ActingRole, m?: Mutation): Promise<ImportBatch> =>
      write('POST', `/branches/${e(branchId)}/import-batches/${e(id)}/approval`, ImportBatch, b, role, m),
    requestFreeWorkout: (branchId: string, memberId: string, b: FreeWorkoutRequestBody, role: ActingRole, m?: Mutation): Promise<CreditRequest> =>
      write('POST', `/branches/${e(branchId)}/members/${e(memberId)}/free-workout-requests`, CreditRequest, b, role, m),
    giveFreeWorkout: (branchId: string, memberId: string, b: FreeWorkoutBody, role: ActingRole, m?: Mutation): Promise<CreatePackageResult> =>
      write('POST', `/branches/${e(branchId)}/members/${e(memberId)}/free-workouts`, CreatePackageResult, b, role, m),
    createPrice: (branchId: string, b: CreatePriceBody, role: ActingRole, m?: Mutation): Promise<PriceEntry> =>
      write('POST', `/branches/${e(branchId)}/price-list`, PriceEntry, b, role, m),
    updatePrice: (branchId: string, priceId: string, b: UpdatePriceBody, role: ActingRole, m?: Mutation): Promise<PriceEntry> =>
      write('PATCH', `/branches/${e(branchId)}/price-list/${e(priceId)}`, PriceEntry, b, role, m),
    retirePrice: (branchId: string, priceId: string, b: RetirePriceBody, role: ActingRole, m?: Mutation): Promise<PriceEntry> =>
      write('POST', `/branches/${e(branchId)}/price-list/${e(priceId)}/retire`, PriceEntry, b, role, m),
    staffList: (branchId: string, role: ActingRole): Promise<StaffList> =>
      one('GET', `/branches/${e(branchId)}/staff`, StaffList, { role }),
    createStaff: (branchId: string, b: CreateStaffBody, role: ActingRole, m?: Mutation): Promise<StaffRow> =>
      write('POST', `/branches/${e(branchId)}/staff`, StaffRow, b, role, m),
    changeStaffRoles: (branchId: string, staffId: string, b: StaffRolesBody, role: ActingRole, m?: Mutation): Promise<StaffRow> =>
      write('POST', `/branches/${e(branchId)}/staff/${e(staffId)}/roles`, StaffRow, b, role, m),
    updateStaffNames: (branchId: string, staffId: string, b: UpdateStaffNamesBody, role: ActingRole, m?: Mutation): Promise<StaffRow> =>
      write('PATCH', `/branches/${e(branchId)}/staff/${e(staffId)}/names`, StaffRow, b, role, m),
    updateStaffDetails: (branchId: string, staffId: string, b: UpdateStaffDetailsBody, role: ActingRole, m?: Mutation): Promise<StaffRow> =>
      write('PATCH', `/branches/${e(branchId)}/staff/${e(staffId)}/details`, StaffRow, b, role, m),
    setStaffAccess: (branchId: string, staffId: string, b: SetStaffAccessBody, role: ActingRole, m?: Mutation): Promise<StaffRow> =>
      write('PUT', `/branches/${e(branchId)}/staff/${e(staffId)}/access`, StaffRow, b, role, m),
    staffFutureAppointments: (branchId: string, staffId: string, role: ActingRole): Promise<FutureAppointmentsCount> =>
      one('GET', `/branches/${e(branchId)}/staff/${e(staffId)}/future-appointments`, FutureAppointmentsCount, { role }),
    purchases: (branchId: string, memberId: string, role: ActingRole): Promise<PurchaseHistory> =>
      one('GET', `/branches/${e(branchId)}/members/${e(memberId)}/purchases`, PurchaseHistory, { role }),
    monthlyTotals: (branchId: string, q: MonthlyQuery, role: ActingRole): Promise<MonthlyReport> =>
      one('GET', `/branches/${e(branchId)}/reports/monthly`, MonthlyReport, { role, query: qs(q) }),
  };
}
