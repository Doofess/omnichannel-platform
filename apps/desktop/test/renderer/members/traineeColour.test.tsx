// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Member } from '@omni/api-contract';
import { Providers } from '../../../src/renderer/app/Providers';
import { MembersPage } from '../../../src/renderer/members/MembersPage';
import { en, member, must, PROVIDERS, TYPES } from '../appointments/bookFixtures';
import { flush, installApi, type Handler } from '../calendar/fakeApi';
import { cleanup, click, render, setNavigatorLanguage, stubMatchMedia } from '../helpers';
import { powersOf } from '../powers';

beforeEach(() => {
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const id = (host: ParentNode, tid: string) => host.querySelector<HTMLElement>(`[data-testid="${tid}"]`);
const calls = (call: ReturnType<typeof vi.fn>, method: string) => call.mock.calls.filter((c) => c[0] === method);
const dlg = (host: ParentNode) => must(host.querySelector<HTMLElement>('dialog[aria-label]:not(.feedback)'), 'dialog');
const choice = (host: ParentNode, key: string) => must(dlg(host).querySelector<HTMLElement>(`[data-colour="${key}"]`), key);

const PARTNER = { member_id: 'M2', display_name: 'Avi Cohen' };

function mountMember(over: Partial<Member> = {}, handlers: Record<string, Handler> = {}) {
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
      <MembersPage branchId="b1" role="trainer" staff={powersOf('trainer')} ownStaffId="S1" selectedId="M1" />
    </Providers>,
  );
  return { host, call, setLive: (v: Partial<Member>) => void (live = v) };
}

const traineeBody = { trainee_colour: { key: 'teal' } } as Partial<Member>;
const coupleBody = { ...traineeBody, couple_id: 'C1', partner: PARTNER, couple_colour: { key: 'blue' } } as Partial<Member>;

describe('the trainee colour row on the member page', () => {
  it('shows the row for a member with trainee_colour', async () => {
    const { host } = mountMember(traineeBody);
    await flush();
    const row = must(id(host, 'member-trainee-colour'), 'row');
    expect(row.textContent).toContain('Calendar colour');
    expect(row.textContent).toContain('Teal');
    expect(id(host, 'member-trainee-colour-hint')!.textContent).toBe('Only you see this colour.');
  });

  it('shows the default text when the key is null', async () => {
    const { host } = mountMember({ trainee_colour: { key: null } } as Partial<Member>);
    await flush();
    expect(id(host, 'member-trainee-colour')!.textContent).toContain('By session type');
  });

  it('no row without trainee_colour', async () => {
    const { host } = mountMember({});
    await flush();
    expect(id(host, 'member-trainee-colour')).toBeNull();
    expect(id(host, 'member-couple-colour')).toBeNull();
  });

  it("picking green calls setMemberColour(branchId, memberId, 'green', role) and reloads the member", async () => {
    const { host, call, setLive } = mountMember(traineeBody, { setMemberColour: () => null });
    await flush();
    await click(id(host, 'member-trainee-colour'));
    await flush();
    setLive({ trainee_colour: { key: 'green' } } as Partial<Member>);
    const before = calls(call, 'member').length;
    await click(choice(host, 'green'));
    await flush();
    expect(calls(call, 'setMemberColour')[0]!.slice(1)).toEqual(['b1', 'M1', 'green', 'trainer']);
    expect(calls(call, 'member').length).toBeGreaterThan(before);
    expect(id(host, 'member-trainee-colour')!.textContent).toContain('Green');
  });

  it('default sends null', async () => {
    const { host, call } = mountMember(traineeBody, { setMemberColour: () => null });
    await flush();
    await click(id(host, 'member-trainee-colour'));
    await flush();
    await click(choice(host, 'default'));
    await flush();
    expect(calls(call, 'setMemberColour')[0]!.slice(1)).toEqual(['b1', 'M1', null, 'trainer']);
  });

  it('a failed save shows the failure and keeps the row', async () => {
    const { host } = mountMember(traineeBody, {
      setMemberColour: () => ({ ok: false, problem: { status: 500, code: 'INTERNAL', fieldErrors: [] } }),
    });
    await flush();
    await click(id(host, 'member-trainee-colour'));
    await flush();
    await click(choice(host, 'green'));
    await flush();
    expect(id(host, 'member-trainee-colour')).not.toBeNull();
    expect(id(host, 'member-pane')!.querySelector('[role="alert"], .banner, [data-tone="danger"]')).not.toBeNull();
  });

  it('the dialog lists default and eleven colours with the trainee title', async () => {
    const { host } = mountMember(traineeBody);
    await flush();
    await click(id(host, 'member-trainee-colour'));
    await flush();
    expect(dlg(host).getAttribute('aria-label')).toBe('Calendar colour for Dana Levi');
    expect(dlg(host).querySelectorAll('[data-colour]')).toHaveLength(12);
    expect(choice(host, 'teal').getAttribute('aria-checked')).toBe('true');
  });
});

describe('the couple colour row on the member page', () => {
  it('shows the couple row in the partner section for a member with couple_colour', async () => {
    const { host } = mountMember(coupleBody);
    await flush();
    const row = must(id(must(id(host, 'section-partner'), 'partner section'), 'member-couple-colour'), 'couple row');
    expect(row.textContent).toContain("Couple's calendar colour");
    expect(row.textContent).toContain('Blue');
    expect(id(host, 'member-couple-colour-hint')!.textContent).toBe('Only you see this colour.');
  });

  it('no couple row without couple_colour', async () => {
    const { host } = mountMember({ ...traineeBody, couple_id: 'C1', partner: PARTNER } as Partial<Member>);
    await flush();
    expect(id(host, 'member-trainee-colour')).not.toBeNull();
    expect(id(host, 'member-couple-colour')).toBeNull();
  });

  it("picking petrol on the couple row calls setCoupleColour(branchId, member.couple_id, 'petrol', role) and reloads the member", async () => {
    const { host, call } = mountMember(coupleBody, { setCoupleColour: () => null });
    await flush();
    const before = calls(call, 'member').length;
    await click(id(host, 'member-couple-colour'));
    await flush();
    await click(choice(host, 'petrol'));
    await flush();
    expect(calls(call, 'setCoupleColour')[0]!.slice(1)).toEqual(['b1', 'C1', 'petrol', 'trainer']);
    expect(calls(call, 'setMemberColour')).toHaveLength(0);
    expect(calls(call, 'member').length).toBeGreaterThan(before);
  });

  it('the couple dialog shows the couple title with both names', async () => {
    const { host } = mountMember(coupleBody);
    await flush();
    await click(id(host, 'member-couple-colour'));
    await flush();
    expect(dlg(host).getAttribute('aria-label')).toBe('Calendar colour for Dana Levi and Avi Cohen');
  });
});
