import { vi } from 'vitest';
import type { BridgeResult, RememberedUser } from '../../../src/shared/bridge';

export const okResult = <T,>(data: T): BridgeResult<T> => ({ ok: true, data });
export const problem = (code: string, status = 400, extra: { retryAfterSeconds?: number } = {}): BridgeResult<never> => ({
  ok: false,
  problem: { status, code, fieldErrors: [], ...extra },
});

export const dana: RememberedUser = { accountId: 'acc-dana', displayName: 'Dana Levi', photoDataUrl: null, lastUsedAt: '2026-10-27T08:00:00Z' };

const later = () => new Date(Date.now() + 60_000).toISOString();

/** window.desktop with every auth method a vi.fn; pass overrides for the ones a test cares about. */
export function installAuth(over: Record<string, unknown> = {}, remembered: RememberedUser[] = []) {
  const auth = {
    signIn: vi.fn().mockResolvedValue(okResult({ accountId: 'acc-1' })),
    signUp: vi.fn().mockResolvedValue(okResult({ checkEmail: true })),
    resetPassword: vi.fn().mockResolvedValue(okResult(null)),
    startDesktopCode: vi.fn().mockResolvedValue(okResult({ challengeId: 'ch-1', resendAfter: later() })),
    verifyDesktopCode: vi.fn().mockResolvedValue(okResult({ remembered: true })),
    remembered: vi.fn().mockResolvedValue(okResult(remembered)),
    quickStart: vi.fn().mockResolvedValue(okResult({ challengeId: 'qc-1', resendAfter: later() })),
    quickVerify: vi.fn().mockResolvedValue(okResult(null)),
    forget: vi.fn().mockResolvedValue(okResult(null)),
    signOut: vi.fn().mockResolvedValue(okResult(null)),
    onSessionEnded: vi.fn(() => () => {}),
    ...over,
  };
  const idle = { onWarning: vi.fn(() => () => {}), stay: vi.fn().mockResolvedValue(okResult(null)) };
  const w = window as unknown as { desktop?: Record<string, unknown> };
  w.desktop = {
    ...(w.desktop ?? {}),
    appVersion: '0.0.0',
    branch: { pilotBranchId: 'b1', whatsAppUrl: 'https://wa.me/972500000000' },
    window: { platform: 'win32', setTitleBarTheme: vi.fn().mockResolvedValue(undefined) },
    auth,
    idle,
    activity: vi.fn(),
  };
  return { auth, idle };
}
