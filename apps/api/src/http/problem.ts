import { DomainError, ERROR_HTTP_STATUS, type ErrorCode } from '@omni/booking-domain';
import { HTTPException } from 'hono/http-exception';
import { ZodError } from 'zod';

// Integrity alarms raised by triggers: logged, never shown.
const INTEGRITY_ALARMS = new Set(['LEDGER_MISMATCH', 'FUNDING_MISMATCH', 'APPEND_ONLY']);
// Guards only an API defect can trip: the client gets INTERNAL_ERROR (500), the cause stays in the log.
const INTERNAL_GUARDS = new Set(['CHALLENGE_IMMUTABLE', 'FUNDING_MISMATCH', 'LEDGER_MISMATCH', 'CLIENT_NUMBER_REQUIRED', 'STAFF_NUMBER_FIXED']);
const SQLSTATE = /^[0-9A-Z]{5}$/;

function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && Object.hasOwn(ERROR_HTTP_STATUS, value);
}

// Driver errors reach us bare (postgres.js) or wrapped (drizzle puts them in `cause`).
function findPgError(err: unknown): { code: string; message?: unknown } | undefined {
  let cur: unknown = err;
  for (let depth = 0; depth < 5 && typeof cur === 'object' && cur !== null; depth += 1) {
    const code = (cur as { code?: unknown }).code;
    if (typeof code === 'string' && SQLSTATE.test(code)) {
      return { code, message: (cur as { message?: unknown }).message };
    }
    cur = (cur as { cause?: unknown }).cause;
  }
  return undefined;
}

/** The SQLSTATE of a database error, bare or wrapped, if there is one. */
export function pgSqlState(err: unknown): string | undefined {
  return findPgError(err)?.code;
}

/**
 * The name of the constraint a database error names (`constraint_name`), bare or wrapped, if there is one. Callers match
 * on this, never on the message text, to tell two unique constraints of one table apart.
 */
export function pgConstraint(err: unknown): string | undefined {
  let cur: unknown = err;
  for (let depth = 0; depth < 5 && typeof cur === 'object' && cur !== null; depth += 1) {
    const name = (cur as { constraint_name?: unknown }).constraint_name;
    if (typeof name === 'string' && name !== '') return name;
    cur = (cur as { cause?: unknown }).cause;
  }
  return undefined;
}

/** D499: the provider guard's own refusal (the trigger's bare code), for a caller that words it differently for a member. */
export function isProviderAccessOffError(err: unknown): boolean {
  const pg = findPgError(err);
  return pg?.code === 'P0001' && pg.message === 'PROVIDER_ACCESS_OFF';
}

// Maps a database error to a §6 code. Anything that is not a known
// business code becomes TEMPORARILY_UNAVAILABLE; the SQL text stays in the log.
export function mapPgError(err: unknown): DomainError {
  const pg = findPgError(err);
  if (pg?.code === 'P0001' && isErrorCode(pg.message) && !INTEGRITY_ALARMS.has(pg.message)) {
    return new DomainError(pg.message);
  }
  if (pg?.code === 'P0001' && typeof pg.message === 'string' && INTERNAL_GUARDS.has(pg.message)) {
    console.error(JSON.stringify({ level: 'error', event: 'internal_guard_violation', guard: pg.message }));
    return new DomainError('INTERNAL_ERROR');
  }
  if (pg?.code === '23P01') return new DomainError('SLOT_UNAVAILABLE');
  console.error(
    JSON.stringify({
      level: 'error',
      event: 'unmapped_pg_error',
      sqlstate: pg?.code ?? null,
      // P0001 text is our own code or an alarm name; other messages may carry SQL text.
      pg_message: pg?.code === 'P0001' ? String(pg.message) : undefined,
    }),
  );
  const unavailable = new DomainError('TEMPORARILY_UNAVAILABLE');
  // A deadlock or serialization failure keeps its cause, so runIdempotent's retryTransientDb can still see it.
  if (pg?.code === '40P01' || pg?.code === '40001') return Object.assign(unavailable, { cause: err });
  return unavailable;
}

const PROBLEM_HEADERS = {
  'content-type': 'application/problem+json',
  'cache-control': 'private, no-store',
} as const;

function problem(code: ErrorCode, detail: string, requestId: string, extra: Record<string, unknown> = {}): Response {
  const status = ERROR_HTTP_STATUS[code];
  const body = { type: 'about:blank', title: code, status, code, detail, request_id: requestId, ...extra };
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...PROBLEM_HEADERS, 'x-request-id': requestId },
  });
}

/** PIN_INVALID with the tries left before the PIN locks, so the client can say so. */
export class PinInvalidError extends DomainError {
  readonly attemptsLeft: number;

  constructor(attemptsLeft: number) {
    super('PIN_INVALID');
    this.name = 'PinInvalidError';
    this.attemptsLeft = attemptsLeft;
  }
}

/** A DomainError that tells the client when to retry (sent as Retry-After). */
export class RetryableError extends DomainError {
  readonly retryAfterSeconds: number;

  constructor(code: ErrorCode, retryAfterSeconds: number, message?: string) {
    super(code, message);
    this.name = 'RetryableError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** VERSION_CONFLICT with the version the row has now, so the client can reload and retry. */
export class VersionConflictError extends DomainError {
  readonly currentVersion: number;

  constructor(currentVersion: number) {
    super('VERSION_CONFLICT');
    this.name = 'VersionConflictError';
    this.currentVersion = currentVersion;
  }
}

export interface FieldError {
  field: string;
  message: string;
}

/** INVALID_REQUEST that names the offending fields (section 5.1 field_errors). */
export class InvalidRequestError extends DomainError {
  readonly fieldErrors: FieldError[];

  constructor(fieldErrors: FieldError[]) {
    super('INVALID_REQUEST');
    this.name = 'InvalidRequestError';
    this.fieldErrors = fieldErrors;
  }
}

/** LINK_INVALID that names the index of the offending link, e.g. `social_links.2.url`. */
export class LinkInvalidError extends DomainError {
  readonly fieldErrors: FieldError[];

  constructor(fieldErrors: FieldError[]) {
    super('LINK_INVALID');
    this.name = 'LinkInvalidError';
    this.fieldErrors = fieldErrors;
  }
}

/** AVAILABILITY_HAS_BOOKINGS: the confirmed bookings an edit would leave outside the windows (time ranges only, D129). */
export class AvailabilityHasBookingsError extends DomainError {
  readonly conflicts: { starts_at: string; ends_at: string }[];

  constructor(conflicts: { starts_at: string; ends_at: string }[]) {
    super('AVAILABILITY_HAS_BOOKINGS');
    this.name = 'AvailabilityHasBookingsError';
    this.conflicts = conflicts;
  }
}

/** OUTSIDE_DEFAULT_WEEK: the indexes of the standing slots (in the request's `slots`) that no template window contains. */
export class OutsideDefaultWeekError extends DomainError {
  readonly conflicts: { index: number }[];

  constructor(indexes: readonly number[]) {
    super('OUTSIDE_DEFAULT_WEEK');
    this.name = 'OutsideDefaultWeekError';
    this.conflicts = indexes.map((index) => ({ index }));
  }
}

/** SLOT_UNAVAILABLE for a tour: the giver's first free 5-minute start that day inside branch hours, or null (a hint only). */
export class SlotUnavailableError extends DomainError {
  readonly nextFreeStartsAt: string | null;

  constructor(nextFreeStartsAt: string | null) {
    super('SLOT_UNAVAILABLE');
    this.name = 'SlotUnavailableError';
    this.nextFreeStartsAt = nextFreeStartsAt;
  }
}

export interface OverlapConflict {
  /** Present only for a conflict the actor may read. */
  appointment_id?: string;
  starts_at: string;
  ends_at: string;
}

/** MEMBER_OVERLAP_CONFIRMATION_REQUIRED: the conflicts the staff actor can see and the token that acknowledges them. */
export class OverlapConfirmationRequiredError extends DomainError {
  readonly conflicts: OverlapConflict[];
  readonly token: string;

  constructor(conflicts: OverlapConflict[], token: string) {
    super('MEMBER_OVERLAP_CONFIRMATION_REQUIRED');
    this.name = 'OverlapConfirmationRequiredError';
    this.conflicts = conflicts;
    this.token = token;
  }
}

/** CONSULTANT_CONFIRMATION_REQUIRED: the member's assigned consultant, whom the chosen provider is not (plan 21, ruling 6). */
export class ConsultantConfirmationRequiredError extends DomainError {
  readonly assignedConsultant: { staff_id: string; display_name: string };

  constructor(assignedConsultant: { staff_id: string; display_name: string }) {
    super('CONSULTANT_CONFIRMATION_REQUIRED');
    this.name = 'ConsultantConfirmationRequiredError';
    this.assignedConsultant = assignedConsultant;
  }
}

/**
 * CLIENT_MOVE_CONFIRMATION_REQUIRED (D500): the phone belongs to a live client of this branch, whose card the move to staff
 * would hide. Names the client so the confirmation can say who and how many workouts are frozen.
 */
export class ClientMoveConfirmationRequiredError extends DomainError {
  readonly client: { member_id: string; name: string; workouts_left: number };

  constructor(client: { member_id: string; name: string; workouts_left: number }) {
    super('CLIENT_MOVE_CONFIRMATION_REQUIRED');
    this.name = 'ClientMoveConfirmationRequiredError';
    // D501: the staff paths read a `linked` flag with the client; the problem body carries only the three named fields.
    this.client = { member_id: client.member_id, name: client.name, workouts_left: client.workouts_left };
  }
}

export interface ProblemOptions {
  operationId?: string;
  retryAfterSeconds?: number;
}

export function toProblem(err: unknown, requestId: string, opts: ProblemOptions = {}): Response {
  const extra: Record<string, unknown> = {};
  const retryAfter = opts.retryAfterSeconds ?? (err instanceof RetryableError ? err.retryAfterSeconds : undefined);
  if (opts.operationId !== undefined) extra.operation_id = opts.operationId;
  if (retryAfter !== undefined) extra.retry_after_seconds = retryAfter;
  const res = toProblemBody(err, requestId, extra);
  if (retryAfter !== undefined) res.headers.set('retry-after', String(retryAfter));
  return res;
}

/** Rebuilds a stored problem for a replay, with the current request id (a replay is a new request). */
export function replayProblem(stored: Record<string, unknown>, requestId: string, operationId: string): Response {
  const status = typeof stored.status === 'number' ? stored.status : 500;
  const body = { ...stored, request_id: requestId, operation_id: operationId };
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...PROBLEM_HEADERS, 'x-request-id': requestId },
  });
}

function toProblemBody(err: unknown, requestId: string, extra: Record<string, unknown>): Response {
  if (err instanceof PinInvalidError) {
    return problem(err.code, 'Wrong PIN.', requestId, { ...extra, attempts_left: err.attemptsLeft });
  }
  if (err instanceof VersionConflictError) {
    return problem(err.code, 'The resource changed; reload it and retry.', requestId, {
      ...extra,
      current_version: err.currentVersion,
    });
  }
  if (err instanceof AvailabilityHasBookingsError) {
    return problem(err.code, 'The edit would leave confirmed bookings outside the available windows.', requestId, {
      ...extra,
      conflicts: err.conflicts,
    });
  }
  if (err instanceof OutsideDefaultWeekError) {
    return problem(err.code, 'A standing slot lies outside the default week.', requestId, {
      ...extra,
      conflicts: err.conflicts,
    });
  }
  if (err instanceof OverlapConfirmationRequiredError) {
    return problem(err.code, 'The member already has an appointment at that time; confirm to book anyway.', requestId, {
      ...extra,
      conflicts: err.conflicts,
      overlap_confirmation: err.token,
    });
  }
  if (err instanceof ConsultantConfirmationRequiredError) {
    return problem(err.code, "The member's regular consultant is someone else; confirm to book anyway.", requestId, {
      ...extra,
      assigned_consultant: err.assignedConsultant,
    });
  }
  if (err instanceof ClientMoveConfirmationRequiredError) {
    return problem(err.code, 'This number belongs to a client of this branch; confirm to move it to staff.', requestId, {
      ...extra,
      client: err.client,
    });
  }
  if (err instanceof SlotUnavailableError) {
    return problem(err.code, 'The giver is busy at that time.', requestId, {
      ...extra,
      details: { next_free_starts_at: err.nextFreeStartsAt },
    });
  }
  if (err instanceof LinkInvalidError) {
    return problem(err.code, 'A link is not allowed for its platform.', requestId, { ...extra, field_errors: err.fieldErrors });
  }
  if (err instanceof InvalidRequestError) {
    return problem(err.code, 'Request validation failed.', requestId, { ...extra, field_errors: err.fieldErrors });
  }
  if (err instanceof DomainError) {
    return problem(err.code, err.message === err.code ? 'Request failed.' : err.message, requestId, extra);
  }
  if (err instanceof ZodError) {
    const field_errors = err.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
    return problem('INVALID_REQUEST', 'Request validation failed.', requestId, { ...extra, field_errors });
  }
  if (err instanceof HTTPException) {
    if (err.status === 404) return problem('NOT_FOUND', 'Not found.', requestId, extra);
    if (err.status === 400) return problem('INVALID_REQUEST', 'Malformed request.', requestId, extra);
    if (err.status === 401) return problem('UNAUTHENTICATED', 'Authentication required.', requestId, extra);
    if (err.status === 403) return problem('FORBIDDEN', 'Forbidden.', requestId, extra);
  }
  const mapped = mapPgError(err);
  return problem(mapped.code, mapped.code === 'TEMPORARILY_UNAVAILABLE' ? 'Temporarily unavailable.' : 'Request failed.', requestId, extra);
}
