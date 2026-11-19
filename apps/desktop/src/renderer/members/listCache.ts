import type { Member } from '@omni/api-contract';

/**
 * The kept opening list of the members screen (L28, D470): memory only, nothing written to disk, dropped on every
 * session end. Keyed by account, branch and acting role so one person's roles never see each other's list (D380).
 * `clearMemberLists` bumps a generation; a keep that started in an older generation is ignored.
 */
const lists = new Map<string, Member[]>();
let generation = 0;

export const memberListKey = (accountId: string, branchId: string, role: string): string => `${accountId}|${branchId}|${role}`;

export function readMemberList(key: string): Member[] | undefined {
  return lists.get(key);
}

/** The generation to pass to `keepMemberList` when a read starts. */
export const memberListGeneration = (): number => generation;

export function keepMemberList(key: string, rows: Member[], startedIn: number = generation): void {
  if (startedIn !== generation) return;
  lists.set(key, rows);
}

/** Drops one kept list (the server refused the refresh). */
export function removeMemberList(key: string): void {
  lists.delete(key);
}

export function clearMemberLists(): void {
  generation += 1;
  lists.clear();
}
