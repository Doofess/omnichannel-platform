import { vi } from 'vitest';
import type { BridgeResult, RememberedUser } from '../../../src/shared/bridge';

export const okResult = <T,>(data: T): BridgeResult<T> => ({ ok: true, data });
export const problem = (
  code: string,
  status = 400,
  extra: { retryAfterSeconds?: number; attemptsLeft?: number } = {},
): BridgeResult<never> => ({
  ok: false,
  problem: { status, code, fieldErrors: [], ...extra },
});

export const dana: RememberedUser = { accountId: 'acc-dana', displayName: 'Dana Levi', photoDataUrl: null, lastUsedAt: '2026-10-27T08:00:00Z', branchNameHe: null, branchNameEn: null, staffRoles: [], formOfAddress: null, lastBranchId: null };

const later = () => new Date(Date.now() + 60_000).toISOString();

/** An unpackaged build: no update checks, no icon. Tests that care replace it (see update/fakeUpdate.ts). */
const offUpdate = () => {
  const s = { state: { kind: 'off' as const }, required: false, startup: 'done' as const };
  return {
    status: vi.fn().mockResolvedValue(s),
    startup: vi.fn().mockResolvedValue(s),
    install: vi.fn().mockResolvedValue(okResult(null)),
    onChanged: vi.fn(() => () => {}),
  };
};

/** The public branch read answers with this link (null for none), or with a failure when `link` is 'fail'. */
export function branchLink(link: string | null | 'fail'): ReturnType<typeof vi.fn> {
  const call = vi.fn(async (method: string) => {
    if (method !== 'publicBranch') throw new Error('unexpected method ' + method);
    return link === 'fail' ? problem('INTERNAL_ERROR', 500) : okResult({ whatsapp_url: link });
  });
  (window as unknown as { desktop: { api: { call: unknown } } }).desktop.api = { call };
  return call;
}

/** window.desktop with every auth method a vi.fn; pass overrides for the ones a test cares about. */
export function installAuth(over: Record<string, unknown> = {}, remembered: RememberedUser[] = []) {
  const auth = {
    remembered: vi.fn().mockResolvedValue(okResult(remembered)),
    quickStart: vi.fn().mockResolvedValue(okResult({ challengeId: 'qc-1', resendAfter: later() })),
    quickVerify: vi.fn().mockResolvedValue(okResult(null)),
    forget: vi.fn().mockResolvedValue(okResult(null)),
    signOut: vi.fn().mockResolvedValue(okResult(null)),
    signInStart: vi.fn().mockResolvedValue(okResult({ challengeId: 'sc-1', resendAfter: later() })),
    signInVerify: vi.fn().mockResolvedValue(okResult({ accountId: 'acc-1' })),
    deskOpen: vi.fn().mockResolvedValue(okResult({ reference: 'K7P3QX', expiresAt: '2026-11-09T08:00:00Z' })),
    deskStatus: vi.fn().mockResolvedValue(okResult({ state: 'open' })),
    deskWithdraw: vi.fn().mockResolvedValue(okResult(null)),
    pinSignIn: vi.fn().mockResolvedValue(okResult(null)),
    setPin: vi.fn().mockResolvedValue(okResult(null)),
    changePin: vi.fn().mockResolvedValue(okResult(null)),
    onSessionEnded: vi.fn(() => () => {}),
    // An override that is a plain function becomes a spy too, so a test can read its calls.
    ...Object.fromEntries(
      Object.entries(over).map(([k, v]) => [k, typeof v === 'function' && !vi.isMockFunction(v) ? vi.fn(v as never) : v]),
    ),
  };
  // The chosen branch of the session; a test reads `branch.choose` calls and fires `branch.onEnded` listeners.
  const branch = {
    pilotBranchId: 'b1',
    choose: vi.fn().mockResolvedValue(okResult(null)),
    onEnded: vi.fn((_cb: (reason: string) => void) => () => {}),
  };
  const idle = { onWarning: vi.fn(() => () => {}), stay: vi.fn().mockResolvedValue(okResult(null)) };
  const w = window as unknown as { desktop?: Record<string, unknown> };
  w.desktop = {
    ...(w.desktop ?? {}),
    appVersion: '0.0.0',
    branch,
    // A test that installed its own api keeps it; otherwise no link until a test gives one (see branchLink): the sign-in screens then show no WhatsApp button.
    api: w.desktop?.api ?? { call: vi.fn().mockResolvedValue(okResult({ whatsapp_url: null })) },
    window: { platform: 'win32', setTitleBarTheme: vi.fn().mockResolvedValue(undefined) },
    auth,
    idle,
    update: offUpdate(),
    activity: vi.fn(),
  };
  return { auth, idle, branch };
}
