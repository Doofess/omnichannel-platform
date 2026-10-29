import { z } from 'zod';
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
import { Device, DeviceRegistered, DeviceRevoked, RegisterDeviceBody, RevokeDeviceBody } from '../devices.js';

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
  response: { kind: 'one' | 'list'; schema: z.ZodType; status?: number };
};

/** Component schema names: every response schema, and the nested ones a client wants a type for. Request bodies and
 *  queries stay inline (a body carries its name as `title`). */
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
};

/** Titles of the inline request bodies, so a generator can name them. */
export const BODY_TITLES = new Map<z.ZodType, string>([
  [SignupProfileBody, 'SignupProfileBody'],
  [PreferencesBody, 'PreferencesBody'],
  [SignoutBody, 'SignoutBody'],
  [PhoneChallengeBody, 'PhoneChallengeBody'],
  [PhoneVerifyBody, 'PhoneVerifyBody'],
  [DeskRequestBody, 'DeskRequestBody'],
  [AdmissionCheckBody, 'AdmissionCheckBody'],
  [RegisterDeviceBody, 'RegisterDeviceBody'],
  [RevokeDeviceBody, 'RevokeDeviceBody'],
]);

const mutate = { auth: 'bearer', actingRole: false, idempotent: true } as const;
const read = { auth: 'bearer', actingRole: false, idempotent: false } as const;
const branchRead = { auth: 'bearer', actingRole: true, idempotent: false } as const;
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
    path: '/operations/{id}',
    operationId: 'operation',
    summary: 'Where an idempotent write stands',
    ...read,
    pathParams: ['id'],
    response: { kind: 'one', schema: Operation },
  },
];
