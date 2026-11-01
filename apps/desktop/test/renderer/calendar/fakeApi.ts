import { act } from 'react';
import { vi } from 'vitest';
import type { Appointment } from '@omni/api-contract';

export type Handler = (...args: unknown[]) => unknown;

/** Installs window.desktop.api.call with one handler per method; a handler returns data (ok), or a ready BridgeResult. */
export function installApi(handlers: Record<string, Handler>) {
  const call = vi.fn(async (method: string, ...args: unknown[]) => {
    const h = handlers[method];
    if (!h) return { ok: false, problem: { status: 404, code: 'NOT_FOUND', fieldErrors: [] } };
    const out = (await h(...args)) as { ok?: boolean } | unknown;
    if (typeof out === 'object' && out !== null && 'ok' in out) return out;
    return { ok: true, data: out };
  });
  const w = window as unknown as { desktop?: Record<string, unknown> };
  w.desktop = {
    ...(w.desktop ?? {}),
    appVersion: '0.0.0',
    window: { platform: 'win32', setTitleBarTheme: vi.fn().mockResolvedValue(undefined) },
    api: { call },
  };
  return call;
}

let seq = 0;
export function appt(startsAt: string, endsAt: string, over: Partial<Appointment> = {}): Appointment {
  seq += 1;
  return {
    id: `a${seq}`,
    branch_id: 'b1',
    member: { id: `m${seq}`, display_name: `Member ${seq}` },
    couple_id: null,
    partner_member_id: null,
    partner_display_name: null,
    provider: { staff_id: 'S1', display_name: 'Dana', kind: 'trainer' },
    type: { id: 't1', name_he: 'אימון אישי', name_en: 'Personal session', color: '#000000' },
    colour: { key: 'blue', source: 'default' },
    starts_at: startsAt,
    ends_at: endsAt,
    duration_minutes: 60,
    status: 'confirmed',
    version: 1,
    history: false,
    unfunded_legacy: false,
    allowed_actions: [],
    ...over,
  } as Appointment;
}

export async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}
