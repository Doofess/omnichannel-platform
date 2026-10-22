// Lets the API client, which is created outside the session provider, tell it that the server ended the session.

let handler: (() => void) | null = null;

/** Problem codes that mean this device's session is over, whichever call received them. */
export const endsSession = (code: string): boolean => code === 'UNAUTHENTICATED' || code === 'SESSION_REVOKED';

/** The session provider registers how to end the session; null unregisters. */
export function setSessionEndHandler(fn: (() => void) | null): void {
  handler = fn;
}

/** Wired to the API client's `onProblem`. */
export function reportApiProblem(problem: { code: string }): void {
  if (endsSession(problem.code)) handler?.();
}
