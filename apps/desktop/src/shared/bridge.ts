// The only surface the sandboxed renderer sees (window.desktop). Tasks 5-9 extend DesktopBridge, CHANNELS and
// BRIDGE_KEYS together; the smoke test compares Object.keys(window.desktop) with BRIDGE_KEYS.
//
// Nothing in this file may carry a credential: no access token, refresh token or device token crosses the bridge,
// in a result, an error or an event.
import type { ActingRole, createApiClient } from '@omni/api-client';
import type { MediaContentType, MediaPurpose } from '@omni/booking-domain/profile';

/** Every IPC channel name, `desktop:<area>:<op>`. Main handles each one and validates the sender. */
export const CHANNELS = Object.freeze({
  windowSetTitleBarTheme: 'desktop:window:setTitleBarTheme',
  authRemembered: 'desktop:auth:remembered',
  authQuickStart: 'desktop:auth:quickStart',
  authQuickVerify: 'desktop:auth:quickVerify',
  authForget: 'desktop:auth:forget',
  authSignOut: 'desktop:auth:signOut',
  authSignInStart: 'desktop:auth:signInStart',
  authSignInVerify: 'desktop:auth:signInVerify',
  authDeskOpen: 'desktop:auth:deskOpen',
  authDeskStatus: 'desktop:auth:deskStatus',
  authDeskWithdraw: 'desktop:auth:deskWithdraw',
  authPinSignIn: 'desktop:auth:pinSignIn',
  authSetPin: 'desktop:auth:setPin',
  authChangePin: 'desktop:auth:changePin',
  authSessionEnded: 'desktop:auth:sessionEnded',
  branchChoose: 'desktop:branch:choose',
  branchEnded: 'desktop:branch:ended',
  apiCall: 'desktop:api:call',
  settingsIdleMinutes: 'desktop:settings:idleMinutes',
  settingsSetIdleMinutes: 'desktop:settings:setIdleMinutes',
  idleWarning: 'desktop:idle:warning',
  idleStay: 'desktop:idle:stay',
  activityPing: 'desktop:activity:ping',
  inboxOpen: 'desktop:inbox:open',
  inboxUnreadCount: 'desktop:inbox:unreadCount',
  mediaImage: 'desktop:media:image',
  mediaFile: 'desktop:media:file',
  mediaChoose: 'desktop:media:choose',
  mediaFromBytes: 'desktop:media:fromBytes',
  mediaUpload: 'desktop:media:upload',
  mediaDiscard: 'desktop:media:discard',
  mapTile: 'desktop:map:tile',
  updateStatus: 'desktop:update:status',
  updateStartup: 'desktop:update:startup',
  updateInstall: 'desktop:update:install',
  updateCheck: 'desktop:update:check',
  updateChanged: 'desktop:update:changed',
} as const);

export type TitleBarTheme = 'light' | 'dark';

/** A chosen or dropped file over this many bytes (50 MiB) is refused before it is read in full or decoded. */
export const MAX_INPUT_BYTES = 52_428_800;

export type ApiClient = ReturnType<typeof createApiClient>;

/** The API methods the renderer may call through `api.call`. Main refuses any other name. */
export const ALLOWED_METHODS = [
  'me',
  'myColours',
  'localities',
  'observances',
  'putMyDetails',
  'patchMyDetails',
  'patchPreferences',
  'checkAdmission',
  'notifications',
  'notification',
  'markNotificationRead',
  'activity',
  'calendar',
  'appointment',
  'providers',
  'myCard',
  'publicBranch',
  'appointmentTypes',
  'availability',
  'appointments',
  'searchAppointments',
  'member',
  'members',
  'memberPhotos',
  'couple',
  'book',
  'moveAppointment',
  'cancelAppointment',
  'tours',
  'tour',
  'tourGivers',
  'bookTour',
  'moveTour',
  'cancelTour',
  'editTourGuest',
  'markTour',
  'preparedTourWhatsapp',
  'changeDuration',
  'preparedReminder',
  'consultantAssignments',
  'reassignConsultant',
  'setTypeColour',
  'setAppointmentColour',
  'setMemberColour',
  'setCoupleColour',
  'listDeskRequests',
  'approveDeskRequest',
  'declineDeskRequest',
  'listPackages',
  'priceList',
  'createPackage',
  'extendPackageExpiry',
  'registerMember',
  'updateClientNumber',
  'updateMemberNames',
  'updateMemberDetails',
  'setMemberActivity',
  'setMembershipExpiry',
  'reassignTrainer',
  'standingSeries',
  'createSeries',
  'changeSeries',
  'stopSeries',
  'creditRequests',
  'creditRequest',
  'approveCreditRequest',
  'rejectCreditRequest',
  'withdrawCreditRequest',
  'importBatches',
  'importBatch',
  'approveImport',
  'requestFreeWorkout',
  'giveFreeWorkout',
  'createPrice',
  'updatePrice',
  'retirePrice',
  'staffList',
  'createStaff',
  'changeStaffRoles',
  'updateStaffNames',
  'updateStaffDetails',
  'recoverAccount',
  'setStaffAccess',
  'staffFutureAppointments',
  'revokeStaffSessions',
  'purchases',
  'monthlyTotals',
  'linkCouple',
  'unlinkCouple',
  'team',
  'card',
  'saveCard',
  'addCertificate',
  'patchCertificate',
  'removeCertificate',
  'setVisibility',
  'saveBranchInfo',
  'saveBranchLocation',
  'saveBranchGallery',
] as const satisfies readonly (keyof ApiClient)[];
export type AllowedMethod = (typeof ALLOWED_METHODS)[number];

/** An API problem in a form that survives structured clone (no Error subclass, no undefined-valued keys). */
export type BridgeProblem = {
  status: number;
  code: string;
  retryAfterSeconds?: number;
  fieldErrors: { field: string; message: string }[];
  requestId?: string;
  conflicts?: unknown[];
  /** MEMBER_OVERLAP_CONFIRMATION_REQUIRED: send back as overlap_confirmation to book anyway. */
  overlapConfirmation?: string;
  /** VERSION_CONFLICT: the stored version. */
  currentVersion?: number;
  /** CONSULTANT_CONFIRMATION_REQUIRED: the member's assigned consultant. */
  assignedConsultant?: { staff_id: string; display_name: string };
  /** CLIENT_MOVE_CONFIRMATION_REQUIRED (D500): the live client whose card the write would hide; send the write again with move_client to go on. */
  client?: { member_id: string; name: string; workouts_left: number };
  /** A wrong PIN or code: how many tries are left (0 = none). */
  attemptsLeft?: number;
  /** SLOT_UNAVAILABLE on a tour: the giver's first free start that day (an instant), or null when none is free. */
  nextFreeStartsAt?: string | null;
};

/**
 * Every bridge method resolves with one of these and never rejects.
 * `network`: the request did not get an answer. `auth`: a Supabase auth error code such as `no_session`.
 */
export type BridgeResult<T> =
  | { ok: true; data: T }
  | { ok: false; problem: BridgeProblem }
  | { ok: false; network: true }
  | { ok: false; auth: string };

/** What the sign-in screen may know about a remembered user. Never a token. */
export type RememberedUser = {
  accountId: string;
  displayName: string;
  /** A 96 px JPEG data URL, or null (the renderer then shows initials). */
  photoDataUrl: string | null;
  /** ISO 8601 instant of the last full or quick sign-in. */
  lastUsedAt: string;
  /** The pilot branch's names for the tile's branch line (D456); null when not known or no role there. */
  branchNameHe: string | null;
  branchNameEn: string | null;
  /** The staff roles held at the pilot branch, in rank order ([] for none); the tile shows the one last worked as (D457). */
  staffRoles: string[];
  /** The person's own form of address, which words their role on the tile (D457). */
  formOfAddress: 'masculine' | 'feminine' | 'prefer_not_to_say' | null;
  /** The branch this person last worked in on this PC; null for an old record or one that never chose. */
  lastBranchId: string | null;
};

/** `branch_signed_out`: a manager signed this person out of the branch; this PC keeps the tile, but the next sign-in needs a WhatsApp code. */
export type SessionEndReason = 'signed_out' | 'idle' | 'revoked' | 'access_off' | 'branch_signed_out';

/**
 * Why the branch in use ended while the session stays open (the person has another usable staff branch): the renderer
 * goes back to the branch chooser. `access_off`: staff access to it was switched off. `branch_signed_out`: a manager
 * signed this session out of it.
 */
export type BranchEndReason = 'access_off' | 'branch_signed_out';

/** A WhatsApp code challenge. `resendAfter` and `expiresAt` are ISO 8601 instants; `expiresAt` is set for the phone sign-in code (D498). */
export type DesktopChallenge = { challengeId: string; resendAfter: string; expiresAt?: string };

/** A reception sign-in request this PC opened. `reference` is what the person tells the desk; `expiresAt` is ISO 8601. */
export type DeskTicket = { reference: string; expiresAt: string };

/**
 * Where that request stands. `closed`: someone else already took the answer. `none`: this PC holds no request.
 * `signed_in`: the desk approved it and this PC is now signed in.
 */
export type DeskState =
  | { state: 'open' | 'declined' | 'withdrawn' | 'expired' | 'closed' | 'none' }
  | { state: 'signed_in'; accountId: string };

/**
 * What a chosen file is for. `photo` serves staff_photo, staff_background, branch_background and branch_gallery;
 * `certificate` serves certificate_file; `preview` serves certificate_preview.
 */
export type FileKind = 'photo' | 'certificate' | 'preview';

/** A file main has checked and shrunk. The renderer holds the token only; the bytes stay in main. */
export type PreparedRef = {
  token: string;
  contentType: MediaContentType;
  byteSize: number;
  /** A 400 px JPEG data URL; null for a PDF. */
  thumbDataUrl: string | null;
};

/**
 * A prepared file. An image certificate also has its 800 px `preview`; a PDF certificate has no preview and its
 * bytes in `pdf`, so the renderer can draw page 1.
 */
export type Chosen = { file: PreparedRef; preview: PreparedRef | null; pdf: Uint8Array | null };

/** Where the app update stands (D362-D364). `off` means an unpackaged or test build: no checks, no icon. */
export type UpdateState =
  | { kind: 'off' }
  | { kind: 'none' }
  | { kind: 'checking' }
  | { kind: 'available'; version: string }
  | { kind: 'downloading'; version: string; percent: number } // 0-100, integer
  | { kind: 'installing'; version: string }
  | { kind: 'failed'; version: string }; // the download failed; the icon stays and the next click tries again

/**
 * `required`: the API refused this version (426 CLIENT_UPDATE_REQUIRED); it stays true until the app restarts.
 * `startup`: `pending` until the check-and-install step before the sign-in screen is over.
 */
export interface UpdateStatus {
  state: UpdateState;
  required: boolean;
  startup: 'pending' | 'done';
}

export interface DesktopBridge {
  appVersion: string;
  /** The build-time branch id. It is not a secret and is fixed for the life of the window. */
  branch: {
    pilotBranchId: string;
    /**
     * Sets the branch this session works in; it must be a usable staff branch of the signed-in person. Refusals keep
     * the session: 403 BRANCH_SIGNED_OUT, STAFF_ACCESS_OFF or STAFF_GRANT_REQUIRED.
     */
    choose(branchId: string): Promise<BridgeResult<null>>;
    /** Fires when the branch in use ended but the session stays (see BranchEndReason). */
    onEnded(cb: (reason: BranchEndReason) => void): () => void;
  };
  window: {
    platform: 'win32';
    setTitleBarTheme(theme: TitleBarTheme): Promise<void>;
  };
  auth: {
    remembered(): Promise<BridgeResult<RememberedUser[]>>;
    quickStart(accountId: string, locale: 'he' | 'en'): Promise<BridgeResult<DesktopChallenge>>;
    quickVerify(accountId: string, challengeId: string, code: string): Promise<BridgeResult<null>>;
    /** Removes the remembered user from this PC, then revokes the device on the server when it can. */
    forget(accountId: string): Promise<BridgeResult<null>>;
    signOut(): Promise<BridgeResult<null>>;
    /** Asks for a WhatsApp sign-in code for `phoneE164` (E.164). */
    signInStart(phoneE164: string, locale: 'he' | 'en'): Promise<BridgeResult<DesktopChallenge>>;
    /** Checks the six-digit code; on success this PC is signed in as that account. */
    signInVerify(challengeId: string, code: string): Promise<BridgeResult<{ accountId: string }>>;
    /** Opens a reception sign-in request for `phoneE164`; the person tells the desk the reference. */
    deskOpen(phoneE164: string): Promise<BridgeResult<DeskTicket>>;
    deskStatus(): Promise<BridgeResult<DeskState>>;
    deskWithdraw(): Promise<BridgeResult<null>>;
    /** The PIN (exactly four digits) crosses the bridge once and is never kept. */
    pinSignIn(accountId: string, pin: string): Promise<BridgeResult<null>>;
    setPin(pin: string): Promise<BridgeResult<null>>;
    changePin(currentPin: string, pin: string): Promise<BridgeResult<null>>;
    /** Fires for every end of a signed-in session, including a sign-out the renderer asked for. */
    onSessionEnded(cb: (reason: SessionEndReason) => void): () => void;
  };
  api: {
    call<K extends AllowedMethod>(
      method: K,
      ...args: Parameters<ApiClient[K]>
    ): Promise<BridgeResult<Awaited<ReturnType<ApiClient[K]>>>>;
  };
  settings: {
    idleMinutes(): Promise<BridgeResult<number>>;
    /** Managers only; 5 to 120 in steps of 5. Resolves with the stored value. */
    setIdleMinutes(minutes: number): Promise<BridgeResult<number>>;
  };
  idle: {
    /** Fires once when 60 s remain; `secondsLeft` is at most 60. */
    onWarning(cb: (secondsLeft: number) => void): () => void;
    stay(): Promise<BridgeResult<null>>;
  };
  inbox: {
    /**
     * Fires when the user clicks a Windows notification (the window is already focused). `id` is the item to open,
     * or null for the summary notification (show the inbox list).
     */
    onOpen(cb: (id: string | null) => void): () => void;
    /** The Activity count (rows that need the person: unread notices, requests they may decide), at most 100, for the acting `role` (D380); without one, the person's first role at the branch. */
    unreadCount(role?: ActingRole): Promise<BridgeResult<number>>;
  };
  /**
   * Everything that touches remote bytes or files goes through main, so the renderer stays without network access
   * (D258, D265). Problem codes of the file methods: MEDIA_TOO_LARGE (413), MEDIA_INVALID (400: not a JPEG, PNG or
   * PDF, a PDF for a photo, empty, unreadable, or an unknown token) and UPLOAD_FAILED (502).
   */
  media: {
    /**
     * A signed Storage link (a `MediaRef.url`) as a `data:image/jpeg|png;base64,…` URL. Main refuses any other link,
     * answers `MEDIA_EXPIRED` (410) when Storage no longer honours it, and `network` after 15 s or a transport error.
     * D432: with `keep === true` main also keeps the picture, encrypted, on this PC across sessions and serves it from
     * there; anything else stores nothing and deletes a stored copy. The renderer passes no id: main reads it from the link.
     */
    image(url: string, keep?: boolean): Promise<BridgeResult<string>>;
    /** The same for a JPEG, PNG or PDF; the type comes from the bytes. */
    file(url: string): Promise<BridgeResult<{ contentType: MediaContentType; bytes: Uint8Array }>>;
    /** Opens the Windows file window (JPEG/PNG for a photo, plus PDF for a certificate); `data: null` when cancelled. */
    choose(kind: Exclude<FileKind, 'preview'>): Promise<BridgeResult<Chosen | null>>;
    /** A dropped file's bytes (or a rendered PDF page for `preview`). The type comes from the bytes, never the name. */
    fromBytes(kind: FileKind, bytes: Uint8Array): Promise<BridgeResult<Chosen>>;
    /** Reserves a fresh upload and PUTs the prepared file. Resolves the `media_id`; the screen saves it on Save. */
    upload(token: string, purpose: MediaPurpose, role: ActingRole): Promise<BridgeResult<{ media_id: string }>>;
    /** Forgets a prepared file. Tokens also expire after 30 minutes and are dropped at every session end. */
    discard(token: string): Promise<void>;
  };
  /** The branch map. Tiles come through main like every other remote byte (D264). */
  map: {
    /**
     * One OpenStreetMap tile as a `data:image/png;base64,…` URL. Main takes integers 0 <= z <= 19 and 0 <= x, y < 2^z
     * only, and answers `network` when OpenStreetMap does not answer.
     */
    tile(z: number, x: number, y: number): Promise<BridgeResult<string>>;
  };
  update: {
    status(): Promise<UpdateStatus>;
    /**
     * Runs the start-up step once (a later call returns the first call's result): check with a 5 s limit, then
     * download and install a newer version. Resolves with `startup: 'done'` when the app goes on to sign-in, or
     * with `installing` while the app is restarting.
     */
    startup(): Promise<UpdateStatus>;
    /** Downloads (with progress through `onChanged`), signs out, installs and restarts. Resolves on failure only. */
    install(): Promise<BridgeResult<null>>;
    /** Reads the feed now (the Update required screen's Try again) and resolves with the status after it. */
    check(): Promise<UpdateStatus>;
    onChanged(cb: (status: UpdateStatus) => void): () => void;
  };
  /** The renderer calls this on keyboard or mouse input; the preload sends at most one ping per 5 s. */
  activity(): void;
}

/** Top-level keys of DesktopBridge. The type check below fails when a key of DesktopBridge is missing here. */
export const BRIDGE_KEYS = [
  'appVersion',
  'branch',
  'window',
  'auth',
  'api',
  'settings',
  'idle',
  'inbox',
  'media',
  'map',
  'update',
  'activity',
] as const satisfies readonly (keyof DesktopBridge)[];

/** Keys of DesktopBridge['auth']; the e2e check compares Object.keys(window.desktop.auth) with this list. */
export const AUTH_KEYS = [
  'remembered',
  'quickStart',
  'quickVerify',
  'forget',
  'signOut',
  'signInStart',
  'signInVerify',
  'deskOpen',
  'deskStatus',
  'deskWithdraw',
  'pinSignIn',
  'setPin',
  'changePin',
  'onSessionEnded',
] as const satisfies readonly (keyof DesktopBridge['auth'])[];

type MissingAuthKeys = Exclude<keyof DesktopBridge['auth'], (typeof AUTH_KEYS)[number]>;
export const authKeysAreComplete: MissingAuthKeys extends never ? true : never = true;

type MissingBridgeKeys = Exclude<keyof DesktopBridge, (typeof BRIDGE_KEYS)[number]>;
export const bridgeKeysAreComplete: MissingBridgeKeys extends never ? true : never = true;
