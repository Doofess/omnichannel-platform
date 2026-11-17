// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Member, StaffRow } from '@omni/api-contract';
import { staffPowers } from '@omni/client-core/staff';
import { Providers } from '../../../src/renderer/app/Providers';
import { MembersPage } from '../../../src/renderer/members/MembersPage';
import { StaffPage } from '../../../src/renderer/staff/StaffPage';
import { en, member, must, PROVIDERS, TYPES } from '../appointments/bookFixtures';
import { flush, installApi, type Handler } from '../calendar/fakeApi';
import { cleanup, click, render, setNavigatorLanguage, stubMatchMedia, typeInto } from '../helpers';
import { powersOf } from '../powers';

beforeEach(() => {
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const problem = (code: string, status = 409) => ({ ok: false, problem: { status, code, fieldErrors: [] } });
const id = (host: ParentNode, tid: string) => host.querySelector<HTMLElement>(`[data-testid="${tid}"]`);
const calls = (call: ReturnType<typeof vi.fn>, method: string) => call.mock.calls.filter((c) => c[0] === method);
const dlg = (host: ParentNode) => must(host.querySelector<HTMLElement>('dialog[aria-label]:not(.feedback)'), 'dialog');

function mountMember(role: 'manager' | 'trainer', over: Partial<Member> = {}, handlers: Record<string, Handler> = {}, staff = powersOf(role), own = 'S9') {
  let live: Partial<Member> = {};
  const call = installApi({
    members: () => ({ data: [member({ id: 'M1' })], next_cursor: null }),
    member: () => member({ id: 'M1', ...over, ...live }),
    listPackages: () => [],
    providers: () => PROVIDERS,
    standingSeries: () => [],
    appointments: () => ({ data: [], next_cursor: null }),
    appointmentTypes: () => TYPES,
    ...handlers,
  });
  const host = render(
    <Providers me={en}>
      <MembersPage branchId="b1" role={role} staff={staff} ownStaffId={own} selectedId="M1" />
    </Providers>,
  );
  return { host, call, setLive: (v: Partial<Member>) => void (live = v) };
}

describe('the names dialog on the member page', () => {
  it('saves the English name beside a mixed-script Hebrew name', async () => {
    const { host, call } = mountMember('manager', { name_he: 'דנה Cohen', display_name: 'דנה Cohen' } as Partial<Member>, {
      updateMemberNames: () => member({ id: 'M1', version: 4 }),
    });
    await flush();
    await click(id(host, 'member-edit-names'));
    await flush();
    expect((id(dlg(host), 'edit-names-he') as HTMLInputElement).value).toBe('דנה Cohen');
    await typeInto(id(dlg(host), 'edit-names-en'), 'Dana');
    await click(id(dlg(host), 'edit-names-confirm'));
    await flush();
    const sent = calls(call, 'updateMemberNames')[0]!;
    expect(sent.slice(1, 4)).toEqual(['b1', 'M1', { name_he: 'דנה Cohen', name_en: 'Dana', expected_member_version: 3 }]);
  });

  it('sends null for a cleared field and refuses both empty', async () => {
    const { host, call } = mountMember('manager', { name_he: 'דנה', name_en: 'Dana' } as Partial<Member>, {
      updateMemberNames: () => member({ id: 'M1', version: 4 }),
    });
    await flush();
    await click(id(host, 'member-edit-names'));
    await flush();
    await typeInto(id(dlg(host), 'edit-names-he'), '');
    await typeInto(id(dlg(host), 'edit-names-en'), '');
    await click(id(dlg(host), 'edit-names-confirm'));
    await flush();
    expect(calls(call, 'updateMemberNames')).toHaveLength(0);
    expect(id(dlg(host), 'names-missing')).not.toBeNull();
    await typeInto(id(dlg(host), 'edit-names-en'), 'Dana');
    await click(id(dlg(host), 'edit-names-confirm'));
    await flush();
    expect(calls(call, 'updateMemberNames')[0]![3]).toEqual({ name_he: null, name_en: 'Dana', expected_member_version: 3 });
  });

  it('a version conflict reads the member again and the next press sends the new version', async () => {
    let n = 0;
    const { host, call, setLive } = mountMember('manager', { name_en: 'Dana' } as Partial<Member>, {
      updateMemberNames: () => (n++ === 0 ? problem('VERSION_CONFLICT') : member({ id: 'M1', version: 8 })),
    });
    await flush();
    await click(id(host, 'member-edit-names'));
    await flush();
    await typeInto(id(dlg(host), 'edit-names-en'), 'Danny');
    await click(id(dlg(host), 'edit-names-confirm'));
    await flush();
    setLive({ version: 7 });
    expect((id(dlg(host), 'edit-names-en') as HTMLInputElement).value).toBe('Danny');
    await click(id(dlg(host), 'edit-names-confirm'));
    await flush();
    await click(id(dlg(host), 'edit-names-confirm'));
    await flush();
    const sent = calls(call, 'updateMemberNames');
    expect(sent[sent.length - 1]![3]).toMatchObject({ name_en: 'Danny', expected_member_version: 7 });
  });

  it('shows NAME_INVALID in the dialog', async () => {
    const { host } = mountMember('manager', { name_en: 'Dana' } as Partial<Member>, { updateMemberNames: () => problem('NAME_INVALID', 400) });
    await flush();
    await click(id(host, 'member-edit-names'));
    await flush();
    await typeInto(id(dlg(host), 'edit-names-en'), 'Danny');
    await click(id(dlg(host), 'edit-names-confirm'));
    await flush();
    expect(dlg(host).textContent).toContain('The name is not valid.');
  });

  it('hides for a member (no permission) and for a trainer on another trainer\'s trainee', async () => {
    const a = mountMember('manager', {}, {}, staffPowers([], 'member'));
    await flush();
    expect(id(a.host, 'member-edit-names')).toBeNull();
    cleanup();
    // The fixture member's trainer is S1.
    const b = mountMember('trainer', {}, {}, powersOf('trainer'), 'S2');
    await flush();
    expect(id(b.host, 'member-edit-names')).toBeNull();
    cleanup();
    const c = mountMember('trainer', {}, {}, powersOf('trainer'), 'S1');
    await flush();
    expect(id(c.host, 'member-edit-names')).not.toBeNull();
  });
});

describe('the names dialog on a staff row', () => {
  const row = (staff_id: string, display_name: string, roles: string[], over: Partial<StaffRow> = {}): StaffRow =>
    ({ staff_id, staff_number: 1, display_name, phone_e164: '+972501110000', state: 'active', roles, version: 3, ...over }) as StaffRow;

  it('staff row edit sends expected_version', async () => {
    const call = installApi({
      staffList: () => ({ staff: [row('s2', 'Dana Coach', ['trainer'], { version: 5, name_he: 'דנה' }), row('s1', 'Mia Boss', ['manager'])] }),
      updateStaffNames: () => row('s2', 'Dana Coach', ['trainer'], { version: 6 }),
    });
    const host = render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Providers me={en}>
          <StaffPage branchId="b1" role="vice_manager" ownStaffId="s1" />
        </Providers>
      </QueryClientProvider>,
    );
    await vi.waitFor(() => expect(host.querySelector('[data-staff="s2"]')).not.toBeNull());
    // The manager row outranks a vice manager: one names button only, on the trainer row.
    expect(host.querySelectorAll('[data-testid="staff-names"]')).toHaveLength(1);
    await click(id(host, 'staff-names'));
    await flush();
    await typeInto(id(dlg(host), 'edit-names-en'), 'Dana');
    await click(id(dlg(host), 'edit-names-confirm'));
    await flush();
    expect(calls(call, 'updateStaffNames')[0]!.slice(1, 4)).toEqual(['b1', 's2', { name_he: 'דנה', name_en: 'Dana', expected_version: 5 }]);
  });
});
