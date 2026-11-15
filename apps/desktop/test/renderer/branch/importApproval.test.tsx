// @vitest-environment jsdom
import type { ImportBatch } from '@omni/api-contract';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import type { StaffRole } from '../../../src/renderer/app/actingRole';
import { BranchPage } from '../../../src/renderer/branch/BranchPage';
import { ImportApproval } from '../../../src/renderer/branch/ImportApproval';
import { flush, installApi, type Handler } from '../calendar/fakeApi';
import { powersOf } from '../powers';
import { buttonByText, cleanup, click, render, stubMatchMedia } from '../helpers';

// jsdom has no <dialog> behaviour: give it the two methods the component calls, with the platform's state change.
beforeEach(() => {
  stubMatchMedia(() => false);
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    },
    close(this: HTMLDialogElement) {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    },
  });
});
afterEach(cleanup);

const HEX = 'abcd' + '0'.repeat(56) + '1234';
const he = { language: 'he', form_of_address: null } as const;

const batch = (over: Partial<ImportBatch> = {}): ImportBatch => ({
  id: 'I1',
  state: 'validated',
  validated_digest: HEX,
  row_counts: { valid: 412, error: 9, pending: 0 },
  issues_sample: [],
  version: 3,
  ...over,
});

function mount(handlers: Record<string, Handler>, role: StaffRole = 'manager') {
  const call = installApi(handlers);
  const host = render(
    <Providers me={he}>
      <ImportApproval branchId="b1" role={role} />
    </Providers>,
  );
  return { host, call };
}
const calls = (call: { mock: { calls: unknown[][] } }, method: string) => call.mock.calls.filter((c) => c[0] === method);
const dialogButton = (host: ParentNode, text: string) => buttonByText(host.querySelector('dialog')!, text);

describe('import approval window', () => {
  it('hidden_without_import_approve', async () => {
    const call = installApi({
      publicBranch: () => ({ ok: false, problem: { status: 404, code: 'NOT_FOUND', fieldErrors: [] } }),
      team: () => [],
      myCard: () => ({ ok: false, problem: { status: 404, code: 'NOT_FOUND', fieldErrors: [] } }),
      importBatches: () => [batch()],
    });
    const host = render(
      <Providers me={he}>
        <BranchPage branchId="b1" role="receptionist" staff={powersOf('receptionist')} />
      </Providers>,
    );
    await flush();
    expect(host.querySelector('[data-testid="import-approval"]')).toBeNull();
    expect(calls(call, 'importBatches')).toHaveLength(0);
  });

  it('shows_counts_and_the_short_code_without_names', async () => {
    const { host } = mount({ importBatches: () => [batch()] });
    await flush();
    const panel = host.querySelector('[data-testid="import-approval"]')!;
    expect(panel.textContent).toContain('412');
    expect(panel.textContent).toContain('9');
    expect(panel.querySelector('bdi')?.textContent).toBe('abcd-1234');
    expect(panel.textContent).toContain('מנויים לייבוא');
    expect(panel.textContent).toContain('מנויים שלא ייובאו');
    expect(panel.textContent).toContain('קוד בדיקה');
  });

  it('nothing_validated_renders_nothing', async () => {
    const { host } = mount({ importBatches: () => [] });
    await flush();
    expect(host.querySelector('[data-testid="import-approval"]')).toBeNull();
    expect(host.textContent).toBe('');
  });

  it('approve_confirms_then_posts_digest_and_version', async () => {
    const { host, call } = mount({ importBatches: () => [batch()], approveImport: () => batch({ approved_digest: HEX }) });
    await flush();
    await click(buttonByText(host, 'אישור הייבוא'));
    // The catalog wraps each argument in bidi isolates.
    expect(host.querySelector('dialog')!.textContent!.replace(/[⁦-⁩]/g, '')).toContain('לאשר ייבוא של 412 מנויים עם קוד הבדיקה abcd-1234?');
    await click(dialogButton(host, 'אישור הייבוא'));
    await flush();
    const sent = calls(call, 'approveImport');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.slice(1, 5)).toEqual([
      'b1',
      'I1',
      { approved_digest: HEX, expected_version: 3 },
      'manager',
    ]);
    expect(sent[0]![5]).toEqual({ idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/) });
  });

  it('a_lost_answer_resends_with_the_same_key', async () => {
    let n = 0;
    const { host, call } = mount({
      importBatches: () => [batch()],
      approveImport: () => (++n === 1 ? { ok: false, network: true } : batch({ approved_digest: HEX })),
    });
    await flush();
    await click(buttonByText(host, 'אישור הייבוא'));
    await click(dialogButton(host, 'אישור הייבוא'));
    await flush();
    await click(dialogButton(host, 'אישור הייבוא'));
    await flush();
    const sent = calls(call, 'approveImport');
    expect(sent).toHaveLength(2);
    expect((sent[1]![5] as { idempotencyKey: string }).idempotencyKey).toBe((sent[0]![5] as { idempotencyKey: string }).idempotencyKey);
  });

  it('a_version_conflict_rereads_and_shows_the_changed_notice', async () => {
    const { host, call } = mount({
      importBatches: () => [batch()],
      importBatch: () => batch(),
      approveImport: () => ({ ok: false, problem: { status: 409, code: 'VERSION_CONFLICT', fieldErrors: [] } }),
    });
    await flush();
    await click(buttonByText(host, 'אישור הייבוא'));
    await click(dialogButton(host, 'אישור הייבוא'));
    await flush();
    expect(calls(call, 'importBatch')).toHaveLength(1);
    expect(host.textContent).toContain('הייבוא השתנה. צריך לבדוק אותו שוב.');
    // The re-read brought the same version, so a second press re-reads and sends nothing.
    await click(dialogButton(host, 'אישור הייבוא'));
    await flush();
    expect(calls(call, 'approveImport')).toHaveLength(1);
    expect(calls(call, 'importBatch')).toHaveLength(2);
  });

  it('a_re_validated_batch_closes_the_dialog_and_the_next_approval_sends_the_new_digest', async () => {
    const HEX2 = 'ef56' + '0'.repeat(56) + '7890';
    let n = 0;
    const { host, call } = mount({
      // Once approved, the server lists the batch with its approval.
      importBatches: () => (n >= 2 ? [batch({ version: 4, validated_digest: HEX2, approved_digest: HEX2, approved_at: new Date().toISOString() })] : [batch()]),
      importBatch: () => batch({ version: 4, validated_digest: HEX2, row_counts: { valid: 411, error: 10, pending: 0 } }),
      approveImport: () =>
        ++n === 1
          ? { ok: false, problem: { status: 409, code: 'VERSION_CONFLICT', fieldErrors: [] } }
          : batch({ version: 4, validated_digest: HEX2, approved_digest: HEX2 }),
    });
    await flush();
    await click(buttonByText(host, 'אישור הייבוא'));
    expect(host.querySelector('dialog')!.hasAttribute('open')).toBe(true);
    await click(dialogButton(host, 'אישור הייבוא'));
    await flush();
    // The re-read carries a new digest: the dialog closes, the banner stays and the panel shows the new code.
    expect(host.querySelector('dialog')!.hasAttribute('open')).toBe(false);
    expect(host.textContent).toContain('הייבוא השתנה. צריך לבדוק אותו שוב.');
    expect(host.querySelector('bdi')?.textContent).toBe('ef56-7890');
    expect(calls(call, 'approveImport')).toHaveLength(1);

    await click(buttonByText(host, 'אישור הייבוא'));
    expect(host.querySelector('dialog')!.textContent!.replace(/[⁦-⁩]/g, '')).toContain('411 מנויים עם קוד הבדיקה ef56-7890');
    await click(dialogButton(host, 'אישור הייבוא'));
    await flush();
    const sent = calls(call, 'approveImport');
    expect(sent).toHaveLength(2);
    expect(sent[1]!.slice(1, 5)).toEqual(['b1', 'I1', { approved_digest: HEX2, expected_version: 4 }, 'manager']);
    expect((sent[1]![5] as { idempotencyKey: string }).idempotencyKey).not.toBe(
      (sent[0]![5] as { idempotencyKey: string }).idempotencyKey,
    );
    expect(host.textContent).toContain('הייבוא אושר.');
  });

  it('a_re_read_batch_that_is_no_longer_validated_leaves_the_list', async () => {
    const { host } = mount({
      importBatches: () => [batch()],
      importBatch: () => batch({ state: 'applied' }),
      approveImport: () => ({ ok: false, problem: { status: 409, code: 'IMPORT_NOT_VALIDATED', fieldErrors: [] } }),
    });
    await flush();
    await click(buttonByText(host, 'אישור הייבוא'));
    await click(dialogButton(host, 'אישור הייבוא'));
    await flush();
    expect(host.querySelector('[data-testid="import-approval"]')).toBeNull();
  });

  it('an_approved_batch_shows_approved_and_no_button', async () => {
    const { host } = mount({ importBatches: () => [batch({ approved_digest: HEX, approved_at: new Date(Date.now() - 24 * 3600 * 1000).toISOString() })] });
    await flush();
    expect(host.textContent).toContain('הייבוא אושר.');
    expect(buttonByText(host, 'אישור הייבוא')).toBeNull();
  });
});

describe('import approval list stays current', () => {
  it('reads_again_after_an_approve_and_drops_an_applied_batch', async () => {
    let listed = 0;
    const { host, call } = mount({
      importBatches: () => (++listed === 1 ? [batch()] : []),
      approveImport: () => batch({ approved_digest: HEX, approved_at: new Date().toISOString() }),
    });
    await flush();
    await click(buttonByText(host, 'אישור הייבוא'));
    await click(dialogButton(host, 'אישור הייבוא'));
    await flush();
    expect(calls(call, 'importBatches')).toHaveLength(2);
    // The operator applied it meanwhile: the second read no longer lists it.
    expect(host.querySelector('[data-testid="import-approval"]')).toBeNull();
    expect(host.textContent).not.toContain('הייבוא אושר.');
  });

  it('reads_again_when_the_window_regains_focus', async () => {
    let listed = 0;
    const { host, call } = mount({
      importBatches: () => (++listed === 1 ? [batch({ approved_digest: HEX, approved_at: new Date().toISOString() })] : []),
    });
    await flush();
    expect(host.textContent).toContain('הייבוא אושר.');
    window.dispatchEvent(new Event('focus'));
    await flush();
    expect(calls(call, 'importBatches')).toHaveLength(2);
    expect(host.querySelector('[data-testid="import-approval"]')).toBeNull();
  });

  it('an_approval_older_than_seven_days_shows_as_expired_without_an_approve_button', async () => {
    // The server refuses a second approval of an approved batch (IMPORT_APPROVAL_REQUIRED); the operator re-validates.
    const old = new Date(Date.now() - 8 * 24 * 3600 * 1000).toISOString();
    const { host } = mount({ importBatches: () => [batch({ approved_digest: HEX, approved_at: old })] });
    await flush();
    expect(host.textContent).not.toContain('הייבוא אושר.');
    expect(host.textContent).toContain('תוקף האישור פג. צריך לבדוק את הייבוא שוב.');
    expect(buttonByText(host, 'אישור הייבוא')).toBeNull();
    cleanup();
    const fresh = new Date(Date.now() - 6 * 24 * 3600 * 1000).toISOString();
    const second = mount({ importBatches: () => [batch({ approved_digest: HEX, approved_at: fresh })] });
    await flush();
    expect(second.host.textContent).toContain('הייבוא אושר.');
  });

  it('a_failed_read_shows_the_message_and_try_again_reads_once_more', async () => {
    let n = 0;
    const { host, call } = mount({
      importBatches: () => (++n === 1 ? { ok: false, network: true } : [batch()]),
    });
    await flush();
    expect(host.textContent).toContain('משהו השתבש');
    expect(host.querySelector('[data-testid="import-approval"]')).toBeNull();
    await click(buttonByText(host, 'ניסיון חוזר'));
    await flush();
    expect(calls(call, 'importBatches')).toHaveLength(2);
    expect(host.querySelector('[data-testid="import-approval"]')).not.toBeNull();
    expect(host.textContent).not.toContain('משהו השתבש');
  });

  it('a_window_left_open_re_evaluates_the_expiry_on_a_timer', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    try {
      const t0 = new Date('2026-11-06T10:00:00Z').getTime();
      vi.setSystemTime(t0);
      // Approved 6 days 23 hours ago: it expires in one hour.
      const approvedAt = new Date(t0 - (7 * 24 - 1) * 3600 * 1000).toISOString();
      const { host } = mount({ importBatches: () => [batch({ approved_digest: HEX, approved_at: approvedAt })] });
      const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
      await settle();
      expect(host.textContent).toContain('הייבוא אושר.');
      await act(async () => void (await vi.advanceTimersByTimeAsync(59 * 60 * 1000)));
      expect(host.textContent).toContain('הייבוא אושר.');
      await act(async () => void (await vi.advanceTimersByTimeAsync(2 * 60 * 1000)));
      expect(host.textContent).not.toContain('הייבוא אושר.');
      expect(host.textContent).toContain('תוקף האישור פג. צריך לבדוק את הייבוא שוב.');
      expect(buttonByText(host, 'אישור הייבוא')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
