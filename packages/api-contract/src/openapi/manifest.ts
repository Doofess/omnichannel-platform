import { z } from 'zod';
import { COLOUR_KEYS } from '@omni/booking-domain';
import { FieldError, Page, Problem } from '../envelope.js';
import {
  AdmissionCheckBody,
  DeskRequestBody,
  InboxQuery,
  PhoneChallengeBody,
  PhoneVerifyBody,
  PreferencesBody,
  SignoutBody,
  SignupProfileBody,
} from '../requests.js';
import {
  AdmissionResult,
  AuthConfiguration,
  DeskRequestOpened,
  DeskRequestWithdrawn,
  Me,
  MeBranch,
  MeDeskDeclined,
  MeDeskExpired,
  MeDeskOpen,
  MeDeskVerification,
  Notification,
  NotificationRead,
  PhoneChallengeIssued,
  PhoneVerified,
  Preferences,
  SessionTokens,
} from '../responses.js';
import {
  Appointment as AppointmentWire,
  AppointmentContact,
  AppointmentListQuery,
  AppointmentType,
  Availability,
  BookBody,
  CancelBody,
  DurationBody,
  TYPE_KINDS,
  FreeWindow,
  MoveBody,
  OfferedStart,
  OverlapConflict,
  PreparedReminder,
  Provider,
} from '../appointments.js';
import {
  Assignment,
  CouplePartner,
  CreatePackageBody,
  createPackageResultOf,
  ExtendExpiryBody,
  Member,
  MemberCredit,
  MemberListQuery,
  MemberPageQuery,
  PACKAGE_KINDS,
  Package as PackageWire,
  PackageKindInput,
  ReassignBody,
  ReassignConsultantBody,
  ReassignResult,
} from '../members.js';
import {
  Couple,
  CoupleRequest,
  CoupleRequestAnswer,
  CoupleRequestAnswered,
  CoupleRequestParty,
  CoupleResult,
  CreateCoupleRequestBody,
  DeskAnswerCoupleRequestBody,
  MemberCoupleRequest,
  UnlinkCoupleBody,
  WithdrawCoupleRequestBody,
} from '../couples.js';
import {
  ChangeSeriesBody,
  CreateSeriesBody,
  SeriesBookedFuture,
  SeriesList,
  SeriesWriteResult,
  StandingOccurrence,
  StandingOccurrenceOutcome,
  StandingSeries,
  StandingSlot,
  StandingSlotBody,
  StopSeriesBody,
} from '../standing.js';
import { BranchInfo, StaffCard } from '../profiles.js';
import { CreateStaffBody, DeactivateStaffBody, StaffList, StaffRoleInput, StaffRolesBody, StaffRow } from '../staff.js';
import { Device, DeviceRegistered, DeviceRevoked, RegisterDeviceBody, RevokeDeviceBody } from '../devices.js';
import { SetColourBodySchema as SetColourBody } from '../colours.js';

// The foundation route manifest (plan 26): the routes the native Android app calls, with the contract schemas each one
// reads and writes. `build.ts` turns it into the OpenAPI 3.1 document; the Android build generates its Kotlin client
// from that document. A route absent here is not part of the generated surface.

/** `POST /auth/signout` response. */
export const SignedOut = z.object({ signed_out: z.boolean(), device_binding_revoked: z.boolean() });
export type SignedOut = z.output<typeof SignedOut>;

const OPERATION_STATES = ['pending', 'succeeded', 'failed', 'expired'] as const;
/** `GET /operations/{id}` response: where an idempotent write stands. `result` is the stored success body. */
export const Operation = z.object({
  id: z.string(),
  state: z.union([z.enum(OPERATION_STATES), z.string()]),
  http_status: z.number().int().optional(),
  result: z.unknown().optional(),
});
export type Operation = z.output<typeof Operation>;

/** `GET /branches/{branch_id}/me/card` answers `{ card }`. */
export const CardEnvelope = z.object({ card: StaffCard });
export type CardEnvelope = z.output<typeof CardEnvelope>;

/** `GET /public/branches/{branch_id}` answers `{ branch }`. */
export const BranchEnvelope = z.object({ branch: BranchInfo });
export type BranchEnvelope = z.output<typeof BranchEnvelope>;

const openString = <const T extends readonly [string, ...string[]]>(known: T) => z.union([z.enum(known), z.string()]);

/**
 * The appointment as a client must read it. The server sends a colour key from the palette it has today, and a newer
 * server may add one (an installed app is older than the API, D119), so the document types the key and source as open
 * enums. The zod contract keeps the closed enums the TypeScript clients index their palettes with.
 */
const AppointmentColour = z.object({
  key: openString(COLOUR_KEYS),
  source: openString(['appointment', 'type', 'default'] as const),
});
const AppointmentDocument = AppointmentWire.extend({ colour: AppointmentColour });

/** One appointment type with the viewer's resolved colour (named so it cannot collide with `AppointmentType`). */
const TypeColour = z.object({
  appointment_type_id: z.string().uuid(),
  kind: openString(TYPE_KINDS),
  name_he: z.string(),
  name_en: z.string().nullable(),
  colour: AppointmentColour,
});
/** `GET /me/colours`, with the open colour key a client must tolerate. */
const MyColours = z.object({ types: z.array(TypeColour) });

/**
 * A package as a client must read it. A newer server may add a package kind (an installed app is older than the API,
 * D119), so the document types the response kind as an open enum; `PackageKindInput` (requests) stays closed.
 */
const PackageKind = openString(PACKAGE_KINDS);
const Package = PackageWire.extend({ kind: PackageKind });
const CreatePackageResult = createPackageResultOf(Package);

// Query strings. They stay inline as parameters (never components); every value is text on the wire.
const CalendarQuery = z.strictObject({
  from: z.string(),
  to: z.string(),
  provider_staff_id: z.string().optional(),
  appointment_type_id: z.string().optional(),
  limit: z.string().optional(),
  cursor: z.string().optional(),
});
const PreparedReminderQuery = z.strictObject({ language: z.enum(['he', 'en']).optional(), member_id: z.string().optional() });
const AppointmentTypesQuery = z.strictObject({ limit: z.string().optional(), cursor: z.string().optional() });
const ProvidersQuery = z.strictObject({
  kind: z.string().optional(),
  appointment_type_id: z.string().optional(),
  member_id: z.string().optional(),
});
const AvailabilityQuery = z.strictObject({
  provider_staff_id: z.string(),
  appointment_type_id: z.string(),
  from: z.string(),
  to: z.string(),
  member_id: z.string().optional(),
  duration_minutes: z.string().optional(),
  exclude_appointment_id: z.string().optional(),
});

export type Route = {
  // PATCH widens the plan's 'GET' | 'POST' | 'PUT': the API serves /me/preferences as PATCH.
  method: 'GET' | 'POST' | 'PUT' | 'PATCH';
  path: string;
  operationId: string;
  summary: string;
  auth: 'bearer' | 'none';
  actingRole: boolean;
  idempotent: boolean;
  pathParams?: string[];
  query?: z.ZodObject;
  body?: z.ZodType;
  response: { kind: 'one' | 'list' | 'array'; schema: z.ZodType; status?: number } | { kind: 'none'; status?: number };
};

/** Component schema names: every response schema, and the nested ones a client wants a type for. Queries stay inline
 *  as parameters; request bodies are components too (`BODY_SCHEMAS`). */
export const COMPONENT_SCHEMAS: Record<string, z.ZodType> = {
  Problem,
  FieldError,
  Page,
  AuthConfiguration,
  Me,
  MeBranch,
  MeDeskOpen,
  MeDeskDeclined,
  MeDeskExpired,
  MeDeskVerification,
  Preferences,
  SignedOut,
  PhoneChallengeIssued,
  PhoneVerified,
  SessionTokens,
  AdmissionResult,
  DeskRequestOpened,
  DeskRequestWithdrawn,
  DeviceRegistered,
  DeviceRevoked,
  Device,
  Notification,
  NotificationRead,
  Operation,
  Appointment: AppointmentDocument,
  AppointmentColour,
  TypeColour,
  MyColours,
  AppointmentType,
  Provider,
  FreeWindow,
  OfferedStart,
  Availability,
  AppointmentContact,
  PreparedReminder,
  OverlapConflict,
  Member,
  MemberCredit,
  StaffCard,
  StaffRow,
  StaffList,
  BranchInfo,
  CardEnvelope,
  BranchEnvelope,
  // The member page (plan 28).
  Package,
  PackageKind,
  CreatePackageResult,
  Assignment,
  ReassignResult,
  Couple,
  CouplePartner,
  CoupleResult,
  CoupleRequest,
  CoupleRequestParty,
  MemberCoupleRequest,
  CoupleRequestAnswered,
  StandingSlot,
  StandingOccurrence,
  StandingOccurrenceOutcome,
  StandingSeries,
  SeriesList,
  SeriesWriteResult,
};

/** Request bodies, named after their contract export. They convert as input types and stay strict. */
export const BODY_SCHEMAS: Record<string, z.ZodType> = {
  SignupProfileBody,
  PreferencesBody,
  SignoutBody,
  PhoneChallengeBody,
  PhoneVerifyBody,
  DeskRequestBody,
  AdmissionCheckBody,
  RegisterDeviceBody,
  RevokeDeviceBody,
  BookBody,
  MoveBody,
  CancelBody,
  DurationBody,
  SetColourBody,
  CreatePackageBody,
  PackageKindInput,
  ExtendExpiryBody,
  ReassignBody,
  ReassignConsultantBody,
  StaffRoleInput,
  CreateStaffBody,
  StaffRolesBody,
  DeactivateStaffBody,
  CreateCoupleRequestBody,
  WithdrawCoupleRequestBody,
  CoupleRequestAnswer,
  DeskAnswerCoupleRequestBody,
  UnlinkCoupleBody,
  SeriesBookedFuture,
  CreateSeriesBody,
  ChangeSeriesBody,
  StopSeriesBody,
  StandingSlotBody,
};

const mutate = { auth: 'bearer', actingRole: false, idempotent: true } as const;
const read = { auth: 'bearer', actingRole: false, idempotent: false } as const;
const branchRead = { auth: 'bearer', actingRole: true, idempotent: false } as const;
/**
 * Personal colour writes: bearer only, no acting role. The routes are last-write-wins on a private row and never read an
 * Idempotency-Key, so the document lists none. The key is neither required nor used: the Android client still sends one
 * on every non-GET request and the server ignores it; the phone clients send none.
 */
const meWrite = { auth: 'bearer', actingRole: false, idempotent: false } as const;
const branchMutate = { auth: 'bearer', actingRole: true, idempotent: true } as const;

export const ROUTES: Route[] = [
  {
    method: 'GET',
    path: '/auth/configuration',
    operationId: 'authConfiguration',
    summary: 'Sign-in options for the sign-in screen',
    auth: 'none',
    actingRole: false,
    idempotent: false,
    response: { kind: 'one', schema: AuthConfiguration },
  },
  { method: 'GET', path: '/me', operationId: 'me', summary: 'The signed-in account', ...read, response: { kind: 'one', schema: Me } },
  {
    method: 'PUT',
    path: '/me/signup-profile',
    operationId: 'putSignupProfile',
    summary: 'Save the form of address chosen at sign-up',
    ...mutate,
    body: SignupProfileBody,
    response: { kind: 'one', schema: Preferences },
  },
  {
    method: 'PATCH',
    path: '/me/preferences',
    operationId: 'patchPreferences',
    summary: 'Change language or form of address',
    ...mutate,
    body: PreferencesBody,
    response: { kind: 'one', schema: Preferences },
  },
  {
    method: 'POST',
    path: '/auth/signout',
    operationId: 'signOut',
    summary: 'End this session, optionally revoking a device',
    ...mutate,
    body: SignoutBody,
    response: { kind: 'one', schema: SignedOut },
  },
  {
    method: 'POST',
    path: '/auth/phone-challenges',
    operationId: 'startPhoneChallenge',
    summary: 'Send a WhatsApp verification code',
    ...mutate,
    body: PhoneChallengeBody,
    response: { kind: 'one', schema: PhoneChallengeIssued },
  },
  {
    method: 'POST',
    path: '/auth/phone-challenges/{challenge_id}/verify',
    operationId: 'verifyPhoneChallenge',
    summary: 'Verify the phone with the code',
    ...mutate,
    pathParams: ['challenge_id'],
    body: PhoneVerifyBody,
    response: { kind: 'one', schema: PhoneVerified },
  },
  {
    method: 'POST',
    path: '/auth/desk-verification',
    operationId: 'openDeskRequest',
    summary: 'Ask the branch desk to verify the member in person',
    ...mutate,
    body: DeskRequestBody,
    response: { kind: 'one', schema: DeskRequestOpened },
  },
  {
    method: 'POST',
    path: '/auth/desk-verification/withdraw',
    operationId: 'withdrawDeskRequest',
    summary: 'Withdraw the open desk request',
    ...mutate,
    response: { kind: 'one', schema: DeskRequestWithdrawn },
  },
  {
    method: 'POST',
    path: '/me/admission-checks',
    operationId: 'checkAdmission',
    summary: 'Check the account against a branch',
    ...mutate,
    body: AdmissionCheckBody,
    response: { kind: 'one', schema: AdmissionResult },
  },
  {
    method: 'PUT',
    path: '/me/devices/{installation_id}/push-token',
    operationId: 'registerDevice',
    summary: "Register or refresh this installation's push token",
    ...mutate,
    pathParams: ['installation_id'],
    body: RegisterDeviceBody,
    response: { kind: 'one', schema: DeviceRegistered },
  },
  {
    method: 'GET',
    path: '/me/devices',
    operationId: 'devices',
    summary: "The account's registered devices",
    ...read,
    response: { kind: 'list', schema: Device },
  },
  {
    method: 'POST',
    path: '/me/devices/{id}/revoke',
    operationId: 'revokeDevice',
    summary: 'Revoke a registered device',
    ...mutate,
    pathParams: ['id'],
    body: RevokeDeviceBody,
    response: { kind: 'one', schema: DeviceRevoked },
  },
  {
    method: 'GET',
    path: '/branches/{branch_id}/me/notifications',
    operationId: 'notifications',
    summary: 'The inbox of one branch',
    ...branchRead,
    pathParams: ['branch_id'],
    query: InboxQuery,
    response: { kind: 'list', schema: Notification },
  },
  {
    method: 'GET',
    path: '/branches/{branch_id}/me/notifications/{id}',
    operationId: 'notification',
    summary: 'One inbox notification',
    ...branchRead,
    pathParams: ['branch_id', 'id'],
    response: { kind: 'one', schema: Notification },
  },
  {
    method: 'POST',
    path: '/branches/{branch_id}/me/notifications/{id}/read',
    operationId: 'markNotificationRead',
    summary: 'Mark a notification read',
    ...branchMutate,
    pathParams: ['branch_id', 'id'],
    response: { kind: 'one', schema: NotificationRead },
  },
  {
    method: 'GET',
    path: '/branches/{branch_id}/appointments',
    operationId: 'listAppointments',
    summary: "Appointments the caller may see, upcoming or past",
    ...branchRead,
    pathParams: ['branch_id'],
    query: AppointmentListQuery,
    response: { kind: 'list', schema: AppointmentDocument },
  },
  {
    method: 'GET',
    path: '/branches/{branch_id}/calendar',
    operationId: 'calendar',
    summary: 'Confirmed appointments of the branch inside a time range (staff)',
    ...branchRead,
    pathParams: ['branch_id'],
    query: CalendarQuery,
    response: { kind: 'list', schema: AppointmentDocument },
  },
  {
    method: 'GET',
    path: '/branches/{branch_id}/appointments/{id}',
    operationId: 'getAppointment',
    summary: 'One appointment',
    ...branchRead,
    pathParams: ['branch_id', 'id'],
    response: { kind: 'one', schema: AppointmentDocument },
  },
  {
    method: 'POST',
    path: '/branches/{branch_id}/appointments',
    operationId: 'bookAppointment',
    summary: 'Book an appointment',
    ...branchMutate,
    pathParams: ['branch_id'],
    body: BookBody,
    response: { kind: 'one', schema: AppointmentDocument, status: 201 },
  },
  {
    method: 'POST',
    path: '/branches/{branch_id}/appointments/{id}/move',
    operationId: 'moveAppointment',
    summary: 'Move an appointment',
    ...branchMutate,
    pathParams: ['branch_id', 'id'],
    body: MoveBody,
    response: { kind: 'one', schema: AppointmentDocument },
  },
  {
    method: 'PATCH',
    path: '/branches/{branch_id}/appointments/{id}/duration',
    operationId: 'changeDuration',
    summary: 'Change the length of an appointment',
    ...branchMutate,
    pathParams: ['branch_id', 'id'],
    body: DurationBody,
    response: { kind: 'one', schema: AppointmentDocument },
  },
  {
    method: 'GET',
    path: '/me/colours',
    operationId: 'myColours',
    summary: 'My appointment colours by type',
    ...read,
    response: { kind: 'one', schema: MyColours },
  },
  {
    method: 'PUT',
    path: '/me/colours/types/{id}',
    operationId: 'setTypeColour',
    summary: 'Set or clear my colour for an appointment type',
    ...meWrite,
    pathParams: ['id'],
    body: SetColourBody,
    response: { kind: 'none' },
  },
  {
    method: 'PUT',
    path: '/appointments/{id}/my-colour',
    operationId: 'setAppointmentColour',
    summary: 'Set or clear my colour for one appointment',
    ...meWrite,
    pathParams: ['id'],
    body: SetColourBody,
    response: { kind: 'none' },
  },
  {
    method: 'POST',
    path: '/branches/{branch_id}/appointments/{id}/cancel',
    operationId: 'cancelAppointment',
    summary: 'Cancel an appointment',
    ...branchMutate,
    pathParams: ['branch_id', 'id'],
    body: CancelBody,
    response: { kind: 'one', schema: AppointmentDocument },
  },
  {
    method: 'GET',
    path: '/branches/{branch_id}/appointments/{id}/contact',
    operationId: 'appointmentContact',
    summary: 'The WhatsApp link to reach the trainer or the branch about an appointment',
    ...branchRead,
    pathParams: ['branch_id', 'id'],
    response: { kind: 'one', schema: AppointmentContact },
  },
  {
    method: 'GET',
    path: '/branches/{branch_id}/appointments/{id}/prepared-whatsapp-reminder',
    operationId: 'preparedReminder',
    summary: 'A prepared WhatsApp reminder for the appointment (opening it is not delivery)',
    ...branchRead,
    pathParams: ['branch_id', 'id'],
    query: PreparedReminderQuery,
    response: { kind: 'one', schema: PreparedReminder },
  },
  {
    method: 'GET',
    path: '/branches/{branch_id}/appointment-types',
    operationId: 'appointmentTypes',
    summary: 'Appointment types the caller may book or see',
    ...branchRead,
    pathParams: ['branch_id'],
    query: AppointmentTypesQuery,
    response: { kind: 'list', schema: AppointmentType },
  },
  {
    method: 'GET',
    path: '/branches/{branch_id}/providers',
    operationId: 'providers',
    summary: 'Trainers and consultants of the branch',
    ...branchRead,
    pathParams: ['branch_id'],
    query: ProvidersQuery,
    response: { kind: 'list', schema: Provider },
  },
  {
    method: 'GET',
    path: '/branches/{branch_id}/availability',
    operationId: 'availability',
    summary: "A provider's free windows and bookable starts",
    ...branchRead,
    pathParams: ['branch_id'],
    query: AvailabilityQuery,
    response: { kind: 'one', schema: Availability },
  },
  {
    method: 'GET',
    path: '/branches/{branch_id}/members',
    operationId: 'members',
    summary: 'Members of the branch (staff)',
    ...branchRead,
    pathParams: ['branch_id'],
    query: MemberListQuery,
    response: { kind: 'list', schema: Member },
  },
  {
    method: 'GET',
    path: '/branches/{branch_id}/members/{id}',
    operationId: 'getMember',
    summary: 'One member (staff)',
    ...branchRead,
    pathParams: ['branch_id', 'id'],
    response: { kind: 'one', schema: Member },
  },
  {
    method: 'GET',
    path: '/branches/{branch_id}/staff',
    operationId: 'staff',
    summary: 'Staff with a live role in the branch (staff.admin)',
    ...branchRead,
    pathParams: ['branch_id'],
    response: { kind: 'one', schema: StaffList },
  },
  {
    method: 'POST',
    path: '/branches/{branch_id}/staff',
    operationId: 'createStaff',
    summary: 'Invite a staff member with roles in the branch; a phone already known adds the roles and answers 200',
    ...branchMutate,
    pathParams: ['branch_id'],
    body: CreateStaffBody,
    response: { kind: 'one', schema: StaffRow, status: 201 },
  },
  {
    method: 'POST',
    path: '/branches/{branch_id}/staff/{id}/roles',
    operationId: 'changeStaffRoles',
    summary: "Add and remove a staff member's roles in the branch",
    ...branchMutate,
    pathParams: ['branch_id', 'id'],
    body: StaffRolesBody,
    response: { kind: 'one', schema: StaffRow },
  },
  {
    method: 'POST',
    path: '/branches/{branch_id}/staff/{id}/deactivate',
    operationId: 'deactivateStaff',
    summary: "Revoke a staff member's roles in the branch",
    ...branchMutate,
    pathParams: ['branch_id', 'id'],
    body: DeactivateStaffBody,
    response: { kind: 'one', schema: StaffRow },
  },
  {
    method: 'GET',
    path: '/branches/{branch_id}/me/card',
    operationId: 'myCard',
    summary: "The caller's own trainer or consultant card",
    ...branchRead,
    pathParams: ['branch_id'],
    response: { kind: 'one', schema: CardEnvelope },
  },
  {
    method: 'GET',
    path: '/public/branches/{branch_id}',
    operationId: 'publicBranch',
    summary: 'The branch page, readable before sign-in',
    auth: 'none',
    actingRole: false,
    idempotent: false,
    pathParams: ['branch_id'],
    response: { kind: 'one', schema: BranchEnvelope },
  },
  {
    method: 'GET',
    path: '/operations/{id}',
    operationId: 'operation',
    summary: 'Where an idempotent write stands',
    ...read,
    pathParams: ['id'],
    response: { kind: 'one', schema: Operation },
  },
  {
    method: 'GET',
    path: '/branches/{branch_id}/members/{id}/packages',
    operationId: 'listPackages',
    summary: "Every package of a member, newest first",
    ...branchRead,
    pathParams: ['branch_id', 'id'],
    query: MemberPageQuery,
    response: { kind: 'list', schema: Package },
  },
  {
    method: 'POST',
    path: '/branches/{branch_id}/members/{id}/packages',
    operationId: 'createPackage',
    summary: "Enter a purchased package",
    ...branchMutate,
    pathParams: ['branch_id', 'id'],
    body: CreatePackageBody,
    response: { kind: 'one', schema: CreatePackageResult, status: 201 },
  },
  {
    method: 'POST',
    path: '/branches/{branch_id}/members/{id}/packages/{package_id}/extend-expiry',
    operationId: 'extendPackageExpiry',
    summary: "Move a package's expiry later, or remove it",
    ...branchMutate,
    pathParams: ['branch_id', 'id', 'package_id'],
    body: ExtendExpiryBody,
    response: { kind: 'one', schema: Package },
  },
  {
    method: 'POST',
    path: '/branches/{branch_id}/members/{id}/trainer-assignments',
    operationId: 'reassignTrainer',
    summary: "Assign the member's trainer",
    ...branchMutate,
    pathParams: ['branch_id', 'id'],
    body: ReassignBody,
    response: { kind: 'one', schema: ReassignResult },
  },
  {
    method: 'POST',
    path: '/branches/{branch_id}/members/{id}/consultant-assignments',
    operationId: 'reassignConsultant',
    summary: "Assign the member's consultant",
    ...branchMutate,
    pathParams: ['branch_id', 'id'],
    body: ReassignConsultantBody,
    response: { kind: 'one', schema: Member },
  },
  {
    method: 'GET',
    path: '/branches/{branch_id}/couples/{id}',
    operationId: 'getCouple',
    summary: "One couple",
    ...branchRead,
    pathParams: ['branch_id', 'id'],
    response: { kind: 'one', schema: Couple },
  },
  {
    method: 'POST',
    path: '/branches/{branch_id}/couples/{id}/unlink',
    operationId: 'unlinkCouple',
    summary: "Unlink a couple",
    ...branchMutate,
    pathParams: ['branch_id', 'id'],
    body: UnlinkCoupleBody,
    response: { kind: 'one', schema: CoupleResult },
  },
  {
    method: 'POST',
    path: '/branches/{branch_id}/couple-requests',
    operationId: 'createCoupleRequest',
    summary: "Ask two members to link as a couple",
    ...branchMutate,
    pathParams: ['branch_id'],
    body: CreateCoupleRequestBody,
    response: { kind: 'one', schema: CoupleRequest, status: 201 },
  },
  {
    method: 'POST',
    path: '/branches/{branch_id}/couple-requests/{id}/withdraw',
    operationId: 'withdrawCoupleRequest',
    summary: "Withdraw an open link request",
    ...branchMutate,
    pathParams: ['branch_id', 'id'],
    body: WithdrawCoupleRequestBody,
    response: { kind: 'one', schema: CoupleRequest },
  },
  {
    method: 'POST',
    path: '/branches/{branch_id}/couple-requests/{id}/desk-answer',
    operationId: 'deskAnswerCoupleRequest',
    summary: "Record a member's answer given at the desk",
    ...branchMutate,
    pathParams: ['branch_id', 'id'],
    body: DeskAnswerCoupleRequestBody,
    response: { kind: 'one', schema: CoupleRequest },
  },
  {
    method: 'GET',
    path: '/branches/{branch_id}/me/couple-requests',
    operationId: 'myCoupleRequests',
    summary: "The link requests waiting for the member",
    ...branchRead,
    pathParams: ['branch_id'],
    response: { kind: 'array', schema: MemberCoupleRequest },
  },
  {
    method: 'POST',
    path: '/branches/{branch_id}/me/couple-requests/{id}/confirm',
    operationId: 'confirmCoupleRequest',
    summary: "The member confirms a link request",
    ...branchMutate,
    pathParams: ['branch_id', 'id'],
    response: { kind: 'one', schema: CoupleRequestAnswered },
  },
  {
    method: 'POST',
    path: '/branches/{branch_id}/me/couple-requests/{id}/decline',
    operationId: 'declineCoupleRequest',
    summary: "The member declines a link request",
    ...branchMutate,
    pathParams: ['branch_id', 'id'],
    response: { kind: 'one', schema: CoupleRequestAnswered },
  },
  {
    method: 'GET',
    path: '/branches/{branch_id}/providers/{profile_id}/standing-series',
    operationId: 'standingSeries',
    summary: "A provider's standing weekly series",
    ...branchRead,
    pathParams: ['branch_id', 'profile_id'],
    response: { kind: 'one', schema: SeriesList },
  },
  {
    method: 'POST',
    path: '/branches/{branch_id}/providers/{profile_id}/standing-series',
    operationId: 'createSeries',
    summary: "Create a standing weekly series",
    ...branchMutate,
    pathParams: ['branch_id', 'profile_id'],
    body: CreateSeriesBody,
    response: { kind: 'one', schema: SeriesWriteResult, status: 201 },
  },
  {
    method: 'PUT',
    path: '/branches/{branch_id}/providers/{profile_id}/standing-series/{series_id}',
    operationId: 'changeSeries',
    summary: "Change a series' weekly times",
    ...branchMutate,
    pathParams: ['branch_id', 'profile_id', 'series_id'],
    body: ChangeSeriesBody,
    response: { kind: 'one', schema: SeriesWriteResult },
  },
  {
    method: 'POST',
    path: '/branches/{branch_id}/providers/{profile_id}/standing-series/{series_id}/stop',
    operationId: 'stopSeries',
    summary: "Stop a standing weekly series",
    ...branchMutate,
    pathParams: ['branch_id', 'profile_id', 'series_id'],
    body: StopSeriesBody,
    response: { kind: 'one', schema: SeriesWriteResult },
  },
];
