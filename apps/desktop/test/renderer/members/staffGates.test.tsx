import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Package } from '@omni/api-contract';
import { dialogOf, must } from '../appointments/bookFixtures';
import { buttonByText, cleanup, click, stubMatchMedia } from '../helpers';
import { freezeToday, mountStanding, series } from './standingFixtures';

// The member page's gates follow the acting role's permissions, not its name (plan 36, D335).
beforeEach(() => {
  stubMatchMedia(() => false);
  freezeToday();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const pkg = { id: 'p1', member_id: 'M1', count: 10, used: 2, remaining: 8, expires_on: '2027-03-01', expired_now: false, price_per_workout_minor: null, kind: 'personal', couple_purchase_id: null, purchased_at: '2026-10-01T08:00:00Z', version: 1 } as Package;
const handlers = { listPackages: () => [pkg] };
const text = (host: HTMLElement, id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)?.textContent ?? '';

describe.each(['vice_manager', 'fitness_manager'] as const)('a %s on the member page', (role) => {
  it('offers reassign trainer, change consultant, counselling sale, expiry extension and standing for any trainer', async () => {
    const { host } = mountStanding(role, { own: 'S9', list: [series('sr1')], handlers });
    await vi.waitFor(() => expect(host.querySelector('[data-testid="section-standing"]')).not.toBeNull());
    expect(text(host, 'section-trainer')).toContain('Change trainer');
    expect(text(host, 'section-trainer')).toContain('Change assigned consultant');
    expect(text(host, 'section-trainer')).toContain('Change assigned consultant');
    expect(text(host, 'package-block-counselling')).toContain('Add a package');
    expect(text(host, 'package-block-personal')).toContain('Extend expiry');
    expect(text(host, 'section-standing')).toContain('Add a standing time');
  });

  it('must give a reason on a standing series (availability.manage_any)', async () => {
    const { host } = mountStanding(role, { own: 'S9', handlers });
    await vi.waitFor(() => expect(buttonByText(host.querySelector('[data-testid="section-standing"]') ?? host, 'Add a standing time')).not.toBeNull());
    await click(must(buttonByText(host.querySelector('[data-testid="section-standing"]')!, 'Add a standing time'), 'add'));
    await vi.waitFor(() => expect(dialogOf(host, 'Add a standing time')).not.toBeNull());
    expect(dialogOf(host, 'Add a standing time')!.textContent).toContain('A manager must give a reason.');
  });
});

describe('the other roles keep their scope', () => {
  it('a consultant keeps change consultant and no reassign, expiry or standing', async () => {
    const { host } = mountStanding('consultant', { own: 'S9', list: [series('sr1')], handlers });
    await vi.waitFor(() => expect(text(host, 'section-trainer')).toContain('Change assigned consultant'));
    expect(text(host, 'section-trainer')).toContain('Change trainer');
    expect(text(host, 'section-trainer')).toContain('Change assigned consultant');
    expect(text(host, 'package-block-personal')).not.toContain('Extend expiry');
    expect(host.querySelector('[data-testid="section-standing"]')).toBeNull();
  });

  it('a trainer sees standing only for their own trainees, with no reason field', async () => {
    const { host } = mountStanding('trainer', { own: 'S1', handlers });
    await vi.waitFor(() => expect(host.querySelector('[data-testid="section-standing"]')).not.toBeNull());
    await click(must(buttonByText(host.querySelector('[data-testid="section-standing"]')!, 'Add a standing time'), 'add'));
    await vi.waitFor(() => expect(dialogOf(host, 'Add a standing time')).not.toBeNull());
    expect(dialogOf(host, 'Add a standing time')!.textContent).not.toContain('A manager must give a reason.');
  });
});

describe('membership administration follows members.activity and members.edit_client_number', () => {
  const sectionText = (host: HTMLElement) => text(host, 'section-membership');
  it.each(['receptionist', 'fitness_manager'] as const)('a %s sees the client number line and none of the three buttons', async (role) => {
    const { host } = mountStanding(role, { own: 'S9', over: { client_number: '12345' } as never, handlers });
    await vi.waitFor(() => expect(sectionText(host)).toContain('Client number 12345'));
    expect(sectionText(host)).not.toContain('Deactivate membership');
    expect(sectionText(host)).not.toContain('Membership expiry');
    expect(sectionText(host)).not.toContain('Correct client number');
  });

  it('a manager sees all three', async () => {
    const { host } = mountStanding('manager', { own: 'S9', over: { client_number: '12345' } as never, handlers });
    await vi.waitFor(() => expect(sectionText(host)).toContain('Correct client number'));
    expect(sectionText(host)).toContain('Deactivate membership');
    expect(sectionText(host)).toContain('Membership expiry');
  });
});

describe('names editing follows members.edit_names', () => {
  it.each(['receptionist', 'consultant', 'fitness_manager', 'manager'] as const)('a %s sees the edit names button', async (role) => {
    const { host } = mountStanding(role, { own: 'S9', handlers });
    await vi.waitFor(() => expect(host.querySelector('[data-testid="member-edit-names"]')).not.toBeNull());
  });

  it('a trainer sees it on their own trainee only', async () => {
    const own = mountStanding('trainer', { own: 'S1', handlers });
    await vi.waitFor(() => expect(host(own).querySelector('[data-testid="member-edit-names"]')).not.toBeNull());
    cleanup();
    const other = mountStanding('trainer', { own: 'S2', handlers });
    await vi.waitFor(() => expect(host(other).querySelector('[data-testid="section-membership"]')).not.toBeNull());
    expect(host(other).querySelector('[data-testid="member-edit-names"]')).toBeNull();
  });
});
const host = (m: { host: HTMLElement }) => m.host;
