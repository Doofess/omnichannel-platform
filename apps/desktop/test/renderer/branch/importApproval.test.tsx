// @vitest-environment jsdom
import type { ImportBatch } from '@omni/api-contract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import type { StaffRole } from '../../../src/renderer/app/actingRole';
import { BranchPage } from '../../../src/renderer/branch/BranchPage';
import { ImportApproval } from '../../../src/renderer/branch/ImportApproval';
import { flush, installApi, type Handler } from '../calendar/fakeApi';
import { powersOf } from '../powers';
import { buttonByText, cleanup, click, render, stubMatchMedia } from '../helpers';

beforeEach(() => stubMatchMedia(() => false));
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

  it('an_approved_batch_shows_approved_and_no_button', async () => {
    const { host } = mount({ importBatches: () => [batch({ approved_digest: HEX, approved_at: '2026-11-05T10:00:00.000Z' })] });
    await flush();
    expect(host.textContent).toContain('הייבוא אושר.');
    expect(buttonByText(host, 'אישור הייבוא')).toBeNull();
  });
});
