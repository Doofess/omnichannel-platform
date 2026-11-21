import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Member } from '@omni/api-contract';
import { useState } from 'react';
import { Providers } from '../../../src/renderer/app/Providers';
import { MemberList } from '../../../src/renderer/members/MemberList';
import { en, member, must } from '../appointments/bookFixtures';
import { flush, installApi, type Handler } from '../calendar/fakeApi';
import { cleanup, click, render, stubMatchMedia } from '../helpers';

beforeEach(() => stubMatchMedia(() => false));
afterEach(cleanup);

const credit = (available: number, bought = true, expired_unused = 0) => ({ available, expired_unused, override_consumptions: 0, bought });
const card = (m: Member) => must(document.querySelector(`[role="option"][data-member-id="${m.id}"]`), `card ${m.id}`);
const tag = (m: Member, name: string) => card(m).querySelector(`[data-testid="member-card-${name}"]`);

const he = { language: 'he', form_of_address: 'masculine' } as const;

function mount(members: Member[], handlers: Record<string, Handler> = {}, role: 'manager' | 'receptionist' = 'manager', me: typeof en | typeof he = en) {
  const call = installApi({ members: () => ({ data: members, next_cursor: null }), memberPhotos: () => ({ data: [] }), ...handlers });
  render(
    <Providers me={me}>
      <MemberList branchId="b1" role={role} ownStaffId="S1" selectedId={null} onPick={() => {}} />
    </Providers>,
  );
  return call;
}

describe('member list cards (D471)', () => {
  it('the badge reads in the member form of address, not the viewer one', async () => {
    const m = member({ id: 'M1', active: false, form_of_address: 'feminine' } as Partial<Member>);
    mount([m], {}, 'manager', he);
    await flush();
    expect(card(m).querySelector('.mp-badge')?.textContent).toBe('לא פעילה');
  });

  it('never-bought hides the type', async () => {
    const m = member({ id: 'M1', credit: credit(0, false), couples_credit: credit(4) } as Partial<Member>);
    mount([m]);
    await flush();
    expect(tag(m, 'workouts')?.textContent).toBe('Couples: 4');
  });

  it('used-up personal shows the renew text marked', async () => {
    const m = member({ id: 'M1', credit: credit(0), couples_credit: null } as Partial<Member>);
    mount([m]);
    await flush();
    const line = must(tag(m, 'workouts'), 'workouts');
    const renew = must(line.querySelector('strong'), 'marked part');
    expect(renew.textContent).toBe('Personal: needs to renew');
    expect(line.textContent).toBe('Personal: needs to renew');
  });

  it('expired with workouts left also renews', async () => {
    const m = member({ id: 'M1', credit: credit(0, true, 3), couples_credit: null } as Partial<Member>);
    mount([m]);
    await flush();
    expect(tag(m, 'workouts')?.querySelector('strong')?.textContent).toBe('Personal: needs to renew');
  });

  it('no credit for a receptionist shows no line', async () => {
    const m = member({ id: 'M1', credit: null, couples_credit: null } as Partial<Member>);
    mount([m], {}, 'receptionist');
    await flush();
    expect(tag(m, 'workouts')).toBeNull();
  });

  it('other gender shows no icon, male and female show theirs with the accessible name', async () => {
    const o = member({ id: 'M1', gender: 'other' } as Partial<Member>);
    const f = member({ id: 'M2', gender: 'female' } as Partial<Member>);
    const a = member({ id: 'M3', gender: 'male' } as Partial<Member>);
    const p = member({ id: 'M4', gender: 'prefer_not_to_say' } as Partial<Member>);
    mount([o, f, a, p]);
    await flush();
    expect(card(o).querySelector('svg[data-icon^="gender"]')).toBeNull();
    expect(card(p).querySelector('svg[data-icon^="gender"]')).toBeNull();
    const female = must(tag(f, 'gender-female'), 'female icon');
    expect(female.getAttribute('aria-label')).toBe('Female');
    expect(female.querySelector('svg[data-icon="gender-female"]')).not.toBeNull();
    expect(tag(a, 'gender-male')?.getAttribute('aria-label')).toBe('Male');
  });

  it('age shows', async () => {
    const m = member({ id: 'M1', age: 26 } as Partial<Member>);
    mount([m]);
    await flush();
    expect(tag(m, 'age')?.textContent).toBe('Age 26');
  });

  it('photos are fetched once per page in one call', async () => {
    const ms = [member({ id: 'M1' }), member({ id: 'M2', display_name: 'Omer' })];
    const image = vi.fn().mockResolvedValue({ ok: true, data: 'data:image/png;base64,AAAA' });
    (window as unknown as { desktop: Record<string, unknown> }).desktop.media = { image };
    const call = mount(ms, {
      memberPhotos: () => ({ data: [{ member_id: 'M1', url: 'https://x/a?t=1', small_url: 'https://x/s?t=1', expires_at: '2099-01-01T00:00:00Z' }] }),
    });
    await flush();
    await flush();
    const asked = call.mock.calls.filter((c) => c[0] === 'memberPhotos');
    expect(asked).toEqual([['memberPhotos', 'b1', ['M1', 'M2'], 'manager']]);
    // The small link is the one drawn in the list.
    expect(image).toHaveBeenCalledWith('https://x/s?t=1', false);
    expect(tag(ms[0]!, 'photo')?.querySelector('img')).not.toBeNull();
  });

  it('a member answered without a photo is asked for again once a minute has passed and the list is read again; one with a photo is not (#164)', async () => {
    const ms = [member({ id: 'M1' }), member({ id: 'M2', display_name: 'Omer' })];
    let now = 1_000_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      (window as unknown as { desktop: Record<string, unknown> }).desktop.media = { image: vi.fn().mockResolvedValue({ ok: true, data: 'data:image/png;base64,AAAA' }) };
      const call = installApi({
        members: () => ({ data: [...ms], next_cursor: null }),
        memberPhotos: () => ({ data: [{ member_id: 'M1', url: 'https://x/a?t=1', small_url: 'https://x/s?t=1', expires_at: '2099-01-01T00:00:00Z' }] }),
      });
      function Host() {
        const [key, setKey] = useState(0);
        return (
          <>
            <button type="button" data-testid="read-again" onClick={() => setKey((k) => k + 1)} />
            <MemberList branchId="b1" role="manager" ownStaffId="S1" selectedId={null} refreshKey={key} onPick={() => {}} />
          </>
        );
      }
      render(
        <Providers me={en}>
          <Host />
        </Providers>,
      );
      await flush();
      await flush();
      const asked = () => call.mock.calls.filter((c) => c[0] === 'memberPhotos').map((c) => c[2]);
      expect(asked()).toEqual([['M1', 'M2']]);

      now += 59_000;
      await click(document.querySelector('[data-testid="read-again"]'));
      await flush();
      expect(asked()).toEqual([['M1', 'M2']]);

      now += 1_000;
      await click(document.querySelector('[data-testid="read-again"]'));
      await flush();
      expect(asked()).toEqual([['M1', 'M2'], ['M2']]);
    } finally {
      clock.mockRestore();
    }
  });

  it('a failed photos call leaves the cards without photos', async () => {
    const m = member({ id: 'M1' });
    mount([m], { memberPhotos: () => ({ ok: false, problem: { status: 500, code: 'INTERNAL', fieldErrors: [] } }) });
    await flush();
    await flush();
    expect(card(m).textContent).toContain('Dana Levi');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(tag(m, 'photo')?.querySelector('svg[data-icon="user"]')).not.toBeNull();
  });

  it('a member without a photo shows the user icon', async () => {
    const m = member({ id: 'M1' });
    mount([m]);
    await flush();
    await flush();
    expect(tag(m, 'photo')?.querySelector('svg[data-icon="user"]')).not.toBeNull();
  });
});
