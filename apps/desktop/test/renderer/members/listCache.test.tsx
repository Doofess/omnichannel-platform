import { act, useState } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Member } from '@omni/api-contract';
import { Providers } from '../../../src/renderer/app/Providers';
import { endSessionInMemory } from '../../../src/renderer/app/sessionEnd';
import { clearMemberLists, keepMemberList, memberListKey, readMemberList } from '../../../src/renderer/members/listCache';
import { MemberList } from '../../../src/renderer/members/MemberList';
import { en, member } from '../appointments/bookFixtures';
import { flush, installApi } from '../calendar/fakeApi';
import { cleanup, click, render, stubMatchMedia, typeInto } from '../helpers';

beforeEach(() => {
  stubMatchMedia(() => false);
  clearMemberLists();
});
afterEach(cleanup);

const dana = member({ id: 'M1', display_name: 'Dana Levi' });
const omer = member({ id: 'M2', display_name: 'Omer Bar' });
const FAIL = { ok: false, problem: { status: 500, code: 'INTERNAL', fieldErrors: [] } };

function defer<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function mount(opts: { accountId?: string; role?: 'trainer' | 'manager'; me?: { language: string; form_of_address: null } } = {}, handler: (q: Record<string, unknown>) => unknown) {
  const call = installApi({ members: (_b, _r, q) => handler(q as Record<string, unknown>) });
  const host = render(
    <Providers me={(opts.me ?? en) as never}>
      <MemberList
        accountId={opts.accountId ?? 'A1'}
        branchId="b1"
        role={opts.role ?? 'trainer'}
        ownStaffId="S1"
        selectedId={null}
        inactiveFilter
        onPick={() => {}}
      />
    </Providers>,
  );
  return { host, call };
}
const names = (host: ParentNode) => [...host.querySelectorAll('.ml-name')].map((n) => n.textContent);
const mark = (host: ParentNode) => host.querySelector('.ml-refreshing');
const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const key = memberListKey('A1', 'b1', 'trainer');

describe('the kept member list', () => {
  it('a second visit shows the kept rows at once with "Updating the list…" and swaps in the answer', async () => {
    const first = mount({}, () => ({ data: [dana], page: null }));
    await flush();
    expect(names(first.host)).toEqual(['Dana Levi']);
    expect(mark(first.host)).toBeNull();
    cleanup();
    const gate = defer<unknown>();
    const second = mount({}, () => gate.promise);
    await flush();
    expect(names(second.host)).toEqual(['Dana Levi']);
    expect(mark(second.host)?.textContent).toContain('Updating the list…');
    await act(async () => gate.resolve({ data: [omer], page: null }));
    await flush();
    expect(names(second.host)).toEqual(['Omer Bar']);
    expect(mark(second.host)).toBeNull();
    expect(readMemberList(key)?.map((m) => m.id)).toEqual(['M2']);
  });

  it('a failed refresh keeps the rows, shows the error banner, hides the mark', async () => {
    keepMemberList(key, [dana]);
    const { host } = mount({}, () => FAIL);
    await flush();
    expect(names(host)).toEqual(['Dana Levi']);
    expect(host.querySelector('.banner, [role="alert"]')).not.toBeNull();
    expect(mark(host)).toBeNull();
    expect(readMemberList(key)?.map((m) => m.id)).toEqual(['M1']);
  });

  it('a refusal of the refresh drops the kept rows and the cache entry; a network failure keeps them', async () => {
    keepMemberList(key, [dana]);
    const refused = mount({}, () => ({ ok: false, problem: { status: 403, code: 'STAFF_GRANT_REQUIRED', fieldErrors: [] } }));
    await flush();
    expect(names(refused.host)).toEqual([]);
    expect(refused.host.querySelector('.banner, [role="alert"]')).not.toBeNull();
    expect(mark(refused.host)).toBeNull();
    expect(readMemberList(key)).toBeUndefined();
    cleanup();
    const next = mount({}, () => ({ ok: false, network: true }));
    await flush();
    expect(names(next.host)).toEqual([]);
    cleanup();
    keepMemberList(key, [dana]);
    const offline = mount({}, () => ({ ok: false, network: true }));
    await flush();
    expect(names(offline.host)).toEqual(['Dana Levi']);
    expect(readMemberList(key)?.map((m) => m.id)).toEqual(['M1']);
  });

  it('the kept rows never offer the previous query load more', async () => {
    const opening = defer<unknown>();
    let openingCalls = 0;
    const { host } = mount({}, (q) => {
      if (q.assigned_trainer_id === undefined) return { data: [omer], page: { has_more: true, next_cursor: 'c1' } };
      openingCalls += 1;
      return openingCalls === 1 ? { data: [dana], page: null } : opening.promise;
    });
    await flush();
    await click(host.querySelector('.ml-all:not(.ml-inactive) input'));
    await flush();
    const more = () => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Load more'));
    expect(more()).toBeDefined();
    await click(host.querySelector('.ml-all:not(.ml-inactive) input'));
    await flush();
    expect(names(host)).toEqual(['Dana Levi']);
    expect(mark(host)).not.toBeNull();
    expect(more()).toBeUndefined();
    await act(async () => opening.resolve({ data: [dana], page: null }));
    await flush();
    expect(mark(host)).toBeNull();
  });

  it('the mark goes when the list turns to waiting for the own staff id', async () => {
    keepMemberList(memberListKey('A1', 'b1', 'manager'), [dana]);
    const gate = defer<unknown>();
    installApi({ members: () => gate.promise });
    let toTrainer!: () => void;
    function Switching() {
      const [role, setRole] = useState<'manager' | 'trainer'>('manager');
      toTrainer = () => setRole('trainer');
      return (
        <Providers me={en as never}>
          <MemberList accountId="A1" branchId="b1" role={role} ownStaffId={null} selectedId={null} inactiveFilter onPick={() => {}} />
        </Providers>
      );
    }
    const host = render(<Switching />);
    await flush();
    expect(mark(host)?.textContent).toContain('Updating the list…');
    await act(async () => toTrainer());
    await flush();
    expect(mark(host)).toBeNull();
  });

  it('a role switch never shows the previous role rows while the new answer is out (D380)', async () => {
    const gate = defer<unknown>();
    installApi({ members: (_b, role) => (role === 'manager' ? { data: [dana, omer], page: null } : gate.promise) });
    let toTrainer!: () => void;
    function Switching() {
      const [role, setRole] = useState<'manager' | 'trainer'>('manager');
      toTrainer = () => setRole('trainer');
      return (
        <Providers me={en as never}>
          <MemberList accountId="A1" branchId="b1" role={role} ownStaffId="S1" selectedId={null} inactiveFilter onPick={() => {}} />
        </Providers>
      );
    }
    const host = render(<Switching />);
    await flush();
    expect(names(host)).toEqual(['Dana Levi', 'Omer Bar']);
    await act(async () => toTrainer());
    await flush();
    expect(names(host)).toEqual([]);
    await act(async () => gate.resolve({ data: [dana], page: null }));
    await flush();
    expect(names(host)).toEqual(['Dana Levi']);
  });

  it('a search, All, inactive only and load more are not kept', async () => {
    const { host } = mount({}, (q) => {
      if (q.cursor) return { data: [omer], page: null };
      return { data: [q.search ? omer : dana], page: { has_more: !q.search && !q.active && q.assigned_trainer_id !== undefined, next_cursor: 'c1' } };
    });
    await flush();
    const opening = readMemberList(key);
    expect(opening?.map((m) => m.id)).toEqual(['M1']);
    const more = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Load more'));
    await click(more);
    await flush();
    expect(readMemberList(key)?.map((m) => m.id)).toEqual(['M1']);
    await click(host.querySelector('.ml-all:not(.ml-inactive) input'));
    await flush();
    expect(readMemberList(key)?.map((m) => m.id)).toEqual(['M1']);
    await click(host.querySelector('.ml-all:not(.ml-inactive) input'));
    await click(host.querySelector('[data-testid="members-inactive"]'));
    await flush();
    expect(readMemberList(key)?.map((m) => m.id)).toEqual(['M1']);
    await click(host.querySelector('[data-testid="members-inactive"]'));
    await typeInto(host.querySelector('input[type="search"]'), 'om');
    await wait(300);
    await flush();
    expect(names(host)).toEqual(['Omer Bar']);
    expect(readMemberList(key)?.map((m) => m.id)).toEqual(['M1']);
  });

  it('account, branch and role keep separate lists', async () => {
    mount({ accountId: 'A1', role: 'trainer' }, () => ({ data: [dana], page: null }));
    await flush();
    expect(readMemberList(memberListKey('A1', 'b1', 'trainer'))).toBeDefined();
    expect(readMemberList(memberListKey('A2', 'b1', 'trainer'))).toBeUndefined();
    expect(readMemberList(memberListKey('A1', 'b2', 'trainer'))).toBeUndefined();
    expect(readMemberList(memberListKey('A1', 'b1', 'manager'))).toBeUndefined();
    cleanup();
    const gate = defer<unknown>();
    const other = mount({ accountId: 'A1', role: 'manager' }, () => gate.promise);
    await flush();
    expect(names(other.host)).toEqual([]);
    expect(mark(other.host)).toBeNull();
  });

  it('endSessionInMemory empties the kept lists and the query cache', async () => {
    keepMemberList(key, [dana]);
    const qc = new QueryClient();
    qc.setQueryData(['x'], 1);
    endSessionInMemory(qc);
    expect(readMemberList(key)).toBeUndefined();
    expect(qc.getQueryData(['x'])).toBeUndefined();
  });

  it('an answer that lands after endSessionInMemory is not kept', async () => {
    const gate = defer<unknown>();
    const { host } = mount({}, () => gate.promise);
    await flush();
    endSessionInMemory(new QueryClient());
    await act(async () => gate.resolve({ data: [dana], page: null }));
    await flush();
    expect(names(host)).toEqual(['Dana Levi']);
    expect(readMemberList(key)).toBeUndefined();
  });

  it('selecting a member (fresh row) does not write the kept list', async () => {
    const changed = { ...dana, display_name: 'Dana Changed' } as Member;
    keepMemberList(key, [dana]);
    const gate = defer<unknown>();
    installApi({ members: () => gate.promise });
    const host = render(
      <Providers me={en as never}>
        <MemberList accountId="A1" branchId="b1" role="trainer" ownStaffId="S1" selectedId={null} fresh={changed} onPick={() => {}} />
      </Providers>,
    );
    await flush();
    expect(names(host)).toEqual(['Dana Changed']);
    expect(readMemberList(key)?.[0]?.display_name).toBe('Dana Levi');
  });

  it('a refresh after an edit keeps the edited row, not the kept copy', async () => {
    const changed = { ...dana, display_name: 'Dana Changed' } as Member;
    keepMemberList(key, [dana]);
    let gate = defer<unknown>();
    let calls = 0;
    installApi({ members: () => (++calls === 1 ? { data: [dana], page: null } : gate.promise) });
    let edit!: () => void;
    let bump!: () => void;
    function Editing() {
      const [fresh, setFresh] = useState<Member | null>(null);
      const [refreshKey, setRefreshKey] = useState(0);
      edit = () => setFresh(changed);
      bump = () => setRefreshKey(1);
      return (
        <Providers me={en as never}>
          <MemberList accountId="A1" branchId="b1" role="trainer" ownStaffId="S1" selectedId={null} fresh={fresh} refreshKey={refreshKey} onPick={() => {}} />
        </Providers>
      );
    }
    const host = render(<Editing />);
    await flush();
    expect(names(host)).toEqual(['Dana Levi']);
    await act(async () => edit());
    await flush();
    expect(names(host)).toEqual(['Dana Changed']);
    await act(async () => bump());
    await flush();
    expect(names(host)).toEqual(['Dana Changed']);
    expect(mark(host)).not.toBeNull();
    await act(async () => gate.resolve({ data: [changed, omer], page: null }));
    await flush();
    expect(names(host)).toEqual(['Dana Changed', 'Omer Bar']);
    expect(mark(host)).toBeNull();
  });

  it('the Hebrew mark reads הרשימה מתעדכנת…', async () => {
    keepMemberList(key, [dana]);
    const gate = defer<unknown>();
    const { host } = mount({ me: { language: 'he', form_of_address: null } }, () => gate.promise);
    await flush();
    expect(mark(host)?.textContent).toContain('הרשימה מתעדכנת…');
  });
});
