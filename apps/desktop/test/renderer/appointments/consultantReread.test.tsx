import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Member } from '@omni/api-contract';
import { Providers } from '../../../src/renderer/app/Providers';
import { ConsultantDialog } from '../../../src/renderer/appointments/ConsultantDialog';
import { flush, installApi, type Handler } from '../calendar/fakeApi';
import { buttonByText, cleanup, click, expectStarred, render, stubMatchMedia } from '../helpers';
import { dialogOf, en, member, must, PROVIDERS, problem } from './bookFixtures';

// The consultant dialog sends the member version of its own read. Two re-reads answering out of order must leave the
// higher version, and a failed re-read says so (issue 80).
beforeEach(() => stubMatchMedia(() => false));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const calls = (call: ReturnType<typeof vi.fn>, method: string) => call.mock.calls.filter((c) => c[0] === method);
const press = (scope: ParentNode, text: string) => click(must(buttonByText(scope, text), `button ${text}`));
async function typeArea(el: Element | null, value: string) {
  if (!(el instanceof HTMLTextAreaElement)) throw new Error('textarea not found');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function mount(handlers: Record<string, Handler>) {
  const call = installApi({ ...handlers });
  const host = render(
    <Providers me={en}>
      <ConsultantDialog open branchId="b1" role="manager" member={member({ id: 'M1', version: 3 })} providers={PROVIDERS} onClose={() => {}} onDone={() => {}} />
    </Providers>,
  );
  return { host, call };
}
async function fill(host: ParentNode) {
  const d = must(dialogOf(host, 'Change assigned consultant'), 'dialog');
  await click(must(d.querySelector('[data-consultant="C9"]'), 'chip'));
  await typeArea(d.querySelector('textarea'), 'moved');
  return d;
}

describe('consultant dialog required marks', () => {
  it('stars the choose heading and the reason', () => {
    installApi({});
    const host = render(
      <Providers me={en}>
        <ConsultantDialog open branchId="b1" role="manager" member={member({ id: 'M1', assigned_consultant: null })} providers={PROVIDERS} onClose={() => {}} onDone={() => {}} />
      </Providers>,
    );
    const d = must(dialogOf(host, 'Choose a consultant'), 'dialog');
    expect(must(d.querySelector('.appt-lead'), 'lead').querySelector('.field-required')).not.toBeNull();
    expectStarred(must(d.querySelector('textarea'), 'reason'));
  });
});

describe('consultant dialog re-reads', () => {
  it('two re-reads answering out of order keep the higher version', async () => {
    const waiting: Array<(m: Member) => void> = [];
    const m = mount({
      member: () => new Promise<Member>((resolve) => waiting.push(resolve)),
      reassignConsultant: () => (waiting.length === 0 ? problem('VERSION_CONFLICT') : member({ id: 'M1', version: 10 })),
    });
    const d = await fill(m.host);
    await press(d, 'Confirm the change');
    await flush();
    await press(d, 'Confirm the change'); // blocked: a second read
    await flush();
    expect(waiting).toHaveLength(2);
    await act(async () => waiting[1]!(member({ id: 'M1', version: 6 })));
    await flush();
    await act(async () => waiting[0]!(member({ id: 'M1', version: 5 }))); // the older read answers last
    await flush();
    await press(d, 'Confirm the change');
    await flush();
    const sent = calls(m.call, 'reassignConsultant');
    expect(sent).toHaveLength(2);
    expect((sent[1]![3] as { expected_member_version: number }).expected_member_version).toBe(6);
  });

  it('a blocked press whose re-read fails shows the read-failed message', async () => {
    let reads = 0;
    const m = mount({
      member: () => {
        reads += 1;
        return { ok: false, problem: { status: 500, code: 'INTERNAL_ERROR', fieldErrors: [] } };
      },
      reassignConsultant: () => problem('VERSION_CONFLICT'),
    });
    const d = await fill(m.host);
    await press(d, 'Confirm the change');
    await flush();
    await press(d, 'Confirm the change');
    await flush();
    expect(reads).toBeGreaterThanOrEqual(2);
    expect(calls(m.call, 'reassignConsultant')).toHaveLength(1);
    expect(d.textContent).toContain('This was updated in the meantime');
    expect(d.textContent).toContain('Something went wrong. Please try again.');
  });
});

// A first assignment is a choice and a later one a change, as on the phone (`ConsultantModel.titleKey`, issue 48).
describe('consultant dialog title', () => {
  function titled(assigned: Member['assigned_consultant']) {
    installApi({});
    return render(
      <Providers me={en}>
        <ConsultantDialog open branchId="b1" role="manager" member={member({ id: 'M1', assigned_consultant: assigned })} providers={PROVIDERS} onClose={() => {}} onDone={() => {}} />
      </Providers>,
    );
  }

  it('says choose for a member without a consultant', () => {
    const host = titled(null);
    expect(dialogOf(host, 'Choose a consultant')).not.toBeNull();
    expect(dialogOf(host, 'Change assigned consultant')).toBeNull();
  });

  it('says change for a member who has one', () => {
    const host = titled({ staff_id: 'C1', display_name: 'Noa Consultant' });
    expect(dialogOf(host, 'Change assigned consultant')).not.toBeNull();
  });
});
