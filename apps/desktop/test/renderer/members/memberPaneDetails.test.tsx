import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Member } from '@omni/api-contract';
import { Providers } from '../../../src/renderer/app/Providers';
import { MembersPage } from '../../../src/renderer/members/MembersPage';
import { en, member, must, PROVIDERS, TYPES } from '../appointments/bookFixtures';
import { flush, installApi } from '../calendar/fakeApi';
import { cleanup, render, stubMatchMedia } from '../helpers';
import { powersOf } from '../powers';

beforeEach(() => stubMatchMedia(() => false));
afterEach(cleanup);

const dana = member({ id: 'M1', display_name: 'Dana Levi', gender: 'female', birth_date: '2000-06-15', email: 'dana@example.com' } as Partial<Member>);

describe('member page details (#164)', () => {
  it('label and value read through the shared pattern; the email stays in one left-to-right run', async () => {
    installApi({
      members: () => ({ data: [dana], next_cursor: null }),
      member: () => dana,
      listPackages: () => [],
      providers: () => PROVIDERS,
      standingSeries: () => [],
      appointments: () => ({ data: [], next_cursor: null }),
      appointmentTypes: () => TYPES,
    });
    const host = render(
      <Providers me={en}>
        <MembersPage branchId="b1" role="manager" staff={powersOf('manager')} ownStaffId="S1" selectedId="M1" />
      </Providers>,
    );
    await flush();
    await flush();
    const line = (tid: string) => must(host.querySelector(`[data-testid="${tid}"]`), tid).textContent ?? '';
    expect(line('member-gender')).toBe('Gender: Female');
    expect(line('member-birth-date')).toBe('Birth date: ⁦15⁩ June ⁦2000⁩');
    // The address is isolated by an element, not by direction marks: a copied line must paste as a plain address.
    expect(line('member-email')).toBe('Email: dana@example.com');
    expect(must(host.querySelector('[data-testid="member-email"] bdi[dir="ltr"]'), 'email bdi').textContent).toBe('dana@example.com');
  });
});
