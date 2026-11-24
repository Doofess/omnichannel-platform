import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { asApi, expectRule, owner, type ApiContext } from './support/db.js';
import {
  randomPhone,
  seedBranch,
  seedBranchIn,
  seedMedia,
  seedMemberActor,
  seedStaffActor,
  seedStaffCardPhoto,
  type Actor,
  type Branch,
} from './support/fixtures.js';

/**
 * D505 (the photo part): a staff account that can act as staff somewhere and has not finished the first form needs a photo
 * on one of its active staff rows' cards before app.set_my_details confirms it; app.me_details reports staff_photo and
 * staff_acts; and app_api can replace a stored staff photo but never clear it (app.guard_staff_photo).
 */

const accountCtx = (actor: Actor): ApiContext => ({ orgId: '', branchId: '', actor: { ...actor, role: 'account' } });
const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

function setMyDetails(actor: Actor): Promise<number> {
  return asApi(accountCtx(actor), async (tx) => {
    const [r] = await tx`
      select app.set_my_details('דנה לוי'::text, 'Dana Levi'::text, 'female'::text, '1990-05-17'::date,
                                null::text, null::integer, null::text, null::text) as v`;
    return Number(r?.['v']);
  });
}

function meDetails(actor: Actor): Promise<Record<string, unknown> | null> {
  return asApi(accountCtx(actor), async (tx) => {
    const [r] = await tx`select app.me_details() as r`;
    return (r?.['r'] ?? null) as Record<string, unknown> | null;
  });
}

async function accountState(accountId: string) {
  const [r] = await owner`
    select version, details_confirmed_at is not null as confirmed from app.app_accounts where id = ${accountId}`;
  return { version: Number(r?.['version']), confirmed: r?.['confirmed'] as boolean };
}

async function staffNames(staffId: string) {
  const [r] = await owner`select name_he, name_en from app.staff_members where id = ${staffId}`;
  return { ...r };
}

/** The form saves: the account version moves, the answer is the stored version and the account is confirmed. */
async function expectSaved(actor: Actor, versionBefore: number): Promise<void> {
  const v = await setMyDetails(actor);
  expect(v).toBeGreaterThan(versionBefore);
  expect(await accountState(actor.accountId)).toEqual({ version: v, confirmed: true });
}

const confirm = (accountId: string) =>
  owner`update app.app_accounts set details_confirmed_at = now() where id = ${accountId}`;

/** An active staff row of the account in the organization, with a live grant in the branch. */
async function addStaffRow(
  b: Branch,
  accountId: string,
  state: 'active' | 'disabled' = 'active',
  withGrant = true,
): Promise<string> {
  const id = randomUUID();
  await owner`
    insert into app.staff_members (id, organization_id, account_id, display_name, state, phone_e164)
    values (${id}, ${b.orgId}, ${accountId}, ${'staff-' + id}, ${state}, ${randomPhone()})`;
  if (withGrant) {
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b.orgId}, ${b.branchId}, ${id}, 'trainer', true, true)`;
  }
  return id;
}

describe('set_my_details wants a staff photo', () => {
  it('an unconfirmed staff account with no card is DETAILS_INCOMPLETE and nothing moves', async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer');
    const before = await accountState(staff.accountId);
    const names = await staffNames(staff.staffId!);
    await expectRule(setMyDetails(staff), 'DETAILS_INCOMPLETE');
    expect(await accountState(staff.accountId)).toEqual(before);
    expect(before.confirmed).toBe(false);
    expect(await staffNames(staff.staffId!)).toEqual(names);
  });

  it('a card that holds only a background does not count', async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer');
    const bg = await seedMedia(b, 'staff_background');
    await owner`
      insert into app.staff_cards (organization_id, branch_id, staff_id, background_media_id)
      values (${b.orgId}, ${b.branchId}, ${staff.staffId!}, ${bg.id})`;
    await expectRule(setMyDetails(staff), 'DETAILS_INCOMPLETE');
  });

  it('its own card photo passes, and the version moves', async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer');
    await seedStaffCardPhoto(b, staff.staffId!);
    const before = await accountState(staff.accountId);
    await expectSaved(staff, before.version);
    expect((await accountState(staff.accountId)).confirmed).toBe(true);
  });

  it('a hidden photo passes too', async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer');
    await seedStaffCardPhoto(b, staff.staffId!, { hidden: true });
    const before = await accountState(staff.accountId);
    await expectSaved(staff, before.version);
  });

  it('two branches: the photo on the other branch card is enough', async () => {
    const a = await seedBranch();
    const other = await seedBranchIn(a.orgId);
    const staff = await seedStaffActor(a, 'trainer');
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${other.orgId}, ${other.branchId}, ${staff.staffId!}, 'trainer', true, true)`;
    await seedStaffCardPhoto(other, staff.staffId!);
    expect((await meDetails(staff))?.['staff_photo']).toBe(true);
    const before = await accountState(staff.accountId);
    await expectSaved(staff, before.version);
  });

  it('a photo only on a staff row that is not active does not count', async () => {
    const a = await seedBranch();
    const staff = await seedStaffActor(a, 'trainer');
    const otherOrg = await seedBranch();
    const old = await addStaffRow(otherOrg, staff.accountId, 'disabled');
    await seedStaffCardPhoto(otherOrg, old);
    expect((await meDetails(staff))?.['staff_photo']).toBe(false);
    await expectRule(setMyDetails(staff), 'DETAILS_INCOMPLETE');
  });

  it('a confirmed staff account with no photo passes', async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer');
    await confirm(staff.accountId);
    const before = await accountState(staff.accountId);
    await expectSaved(staff, before.version);
  });

  it('a member account passes with no photo', async () => {
    const b = await seedBranch();
    const member = await seedMemberActor(b);
    const before = await accountState(member.accountId);
    await expectSaved(member, before.version);
  });

  it('a confirmed member who later becomes staff saves the reopened form with no photo', async () => {
    const b = await seedBranch();
    const member = await seedMemberActor(b);
    await confirm(member.accountId);
    await addStaffRow(b, member.accountId);
    const before = await accountState(member.accountId);
    await expectSaved(member, before.version);
  });

  it('an account whose only grant is revoked is not asked, and staff_acts is false', async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer');
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${staff.staffId!}`;
    expect((await meDetails(staff))?.['staff_acts']).toBe(false);
    const before = await accountState(staff.accountId);
    await expectSaved(staff, before.version);
  });

  it('an account whose access is off at its only branch is not asked, and staff_acts is false', async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer');
    await owner`
      insert into app.staff_branch_access_off (organization_id, branch_id, staff_id)
      values (${b.orgId}, ${b.branchId}, ${staff.staffId!})`;
    expect((await meDetails(staff))?.['staff_acts']).toBe(false);
    const before = await accountState(staff.accountId);
    await expectSaved(staff, before.version);
  });
});

describe('me_details reports the photo', () => {
  it('staff_photo is false with no photo and staff_acts is true', async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer');
    const r = await meDetails(staff);
    expect(r).toMatchObject({ kind: 'staff', staff_photo: false, staff_acts: true });
  });

  it('staff_photo is true with its own photo', async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer');
    await seedStaffCardPhoto(b, staff.staffId!);
    expect((await meDetails(staff))?.['staff_photo']).toBe(true);
  });

  it('staff_photo is true with only the other branch photo', async () => {
    const a = await seedBranch();
    const other = await seedBranchIn(a.orgId);
    const staff = await seedStaffActor(a, 'trainer');
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${other.orgId}, ${other.branchId}, ${staff.staffId!}, 'trainer', true, true)`;
    await seedStaffCardPhoto(other, staff.staffId!);
    expect((await meDetails(staff))?.['staff_photo']).toBe(true);
  });

  it('a member reads staff_photo and staff_acts as false', async () => {
    const b = await seedBranch();
    const member = await seedMemberActor(b);
    expect(await meDetails(member)).toMatchObject({ kind: 'member', staff_photo: false, staff_acts: false });
  });
});

describe('app_api never clears a staff photo', () => {
  const photoOf = async (cardId: string) => {
    const [r] = await owner`select photo_media_id from app.staff_cards where id = ${cardId}`;
    return r?.['photo_media_id'] as string | null;
  };

  it('the owner of the card clearing it is FORBIDDEN and the column stays', async () => {
    const b = await seedBranch();
    const trainer = await seedStaffActor(b, 'trainer', { write: true });
    const { cardId, mediaId } = await seedStaffCardPhoto(b, trainer.staffId!);
    await expectRule(
      asApi(ctxOf(b, trainer), (tx) => tx`update app.staff_cards set photo_media_id = null where id = ${cardId}`),
      'FORBIDDEN',
    );
    expect(await photoOf(cardId)).toBe(mediaId);
  });

  it('a manager with a write grant clearing it is FORBIDDEN', async () => {
    const b = await seedBranch();
    const trainer = await seedStaffActor(b, 'trainer', { write: true });
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const { cardId, mediaId } = await seedStaffCardPhoto(b, trainer.staffId!);
    await expectRule(
      asApi(ctxOf(b, manager), (tx) => tx`update app.staff_cards set photo_media_id = null where id = ${cardId}`),
      'FORBIDDEN',
    );
    expect(await photoOf(cardId)).toBe(mediaId);
  });

  it('null on a card with no photo passes', async () => {
    const b = await seedBranch();
    const trainer = await seedStaffActor(b, 'trainer', { write: true });
    const cardId = randomUUID();
    await owner`
      insert into app.staff_cards (id, organization_id, branch_id, staff_id)
      values (${cardId}, ${b.orgId}, ${b.branchId}, ${trainer.staffId!})`;
    await asApi(ctxOf(b, trainer), (tx) => tx`update app.staff_cards set photo_media_id = null where id = ${cardId}`);
    expect(await photoOf(cardId)).toBeNull();
  });

  it('replacing it with another attached staff photo of the branch passes', async () => {
    const b = await seedBranch();
    const trainer = await seedStaffActor(b, 'trainer', { write: true });
    const { cardId } = await seedStaffCardPhoto(b, trainer.staffId!);
    const next = await seedMedia(b, 'staff_photo');
    await asApi(
      ctxOf(b, trainer),
      (tx) => tx`update app.staff_cards set photo_media_id = ${next.id} where id = ${cardId}`,
    );
    expect(await photoOf(cardId)).toBe(next.id);
  });

  it('clearing the background still passes', async () => {
    const b = await seedBranch();
    const trainer = await seedStaffActor(b, 'trainer', { write: true });
    const { cardId, mediaId } = await seedStaffCardPhoto(b, trainer.staffId!);
    const bg = await seedMedia(b, 'staff_background');
    await owner`update app.staff_cards set background_media_id = ${bg.id} where id = ${cardId}`;
    await asApi(ctxOf(b, trainer), (tx) => tx`update app.staff_cards set background_media_id = null where id = ${cardId}`);
    const [r] = await owner`select background_media_id from app.staff_cards where id = ${cardId}`;
    expect(r?.['background_media_id']).toBeNull();
    expect(await photoOf(cardId)).toBe(mediaId);
  });

  it('the owner role clears it', async () => {
    const b = await seedBranch();
    const trainer = await seedStaffActor(b, 'trainer');
    const { cardId } = await seedStaffCardPhoto(b, trainer.staffId!);
    await owner`update app.staff_cards set photo_media_id = null where id = ${cardId}`;
    expect(await photoOf(cardId)).toBeNull();
  });
});
