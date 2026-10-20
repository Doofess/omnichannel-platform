import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { asApi, expectSqlState, owner } from './support/db.js';
import { seedBranch, seedMemberActor, seedOutboxEvent } from './support/fixtures.js';

// Plan 4, Task 7: app_api may mark a notice read and nothing else.
async function world() {
  const b = await seedBranch();
  const m = await seedMemberActor(b);
  const event = await seedOutboxEvent(b);
  const [row] = await owner`
    insert into app.notification_inbox
      (organization_id, branch_id, recipient_member_id, source_event_id, kind, template_key, template_args,
       target_kind, target_id, not_before)
    values (${b.orgId}, ${b.branchId}, ${m.memberId}, ${event}, 'appointment', 'reminder_24h',
            ${owner.json({ counterpart_name: 'Dana' })}, 'appointment', ${randomUUID()}, now())
    returning id::text as id`;
  return { b, m, id: row!['id'] as string };
}

describe('notification_inbox update privilege for app_api', () => {
  it('can set read_at on its own row', async () => {
    const { b, m, id } = await world();
    const rows = await asApi({ orgId: b.orgId, branchId: b.branchId, actor: m }, (tx) =>
      tx`update app.notification_inbox set read_at = now() where id = ${id} returning read_at`);
    expect(rows).toHaveLength(1);
    expect(rows[0]!['read_at']).not.toBeNull();
  });

  it.each([
    ['visibility_state', "visibility_state = 'withdrawn'"],
    ['template_args', "template_args = '{}'::jsonb"],
    ['template_key', "template_key = 'reminder_2h'"],
    ['not_before', "not_before = now() + interval '1 day'"],
    ['recipient_member_id', 'recipient_member_id = recipient_member_id'],
  ])('cannot change %s (42501)', async (_column, assignment) => {
    const { b, m, id } = await world();
    await expectSqlState(
      asApi({ orgId: b.orgId, branchId: b.branchId, actor: m }, (tx) =>
        tx.unsafe(`update app.notification_inbox set ${assignment} where id = '${id}'`)),
      '42501',
    );
    const [row] = await owner`select visibility_state, template_args from app.notification_inbox where id = ${id}`;
    expect(row).toMatchObject({ visibility_state: 'visible', template_args: { counterpart_name: 'Dana' } });
  });
});
