import { useRef, useState } from 'react';

/**
 * After a VERSION_CONFLICT the dialog asks the page to read the member again (`onConflict`) and must not send until that
 * read has supplied a newer version: a press during the read, or after it failed, would send the old version and meet
 * another VERSION_CONFLICT. `blocked` holds while the member's version is the one that conflicted; the page keeps showing
 * the last member until the new read arrives, so a failed read leaves the dialog blocked. The button stays enabled: a
 * press while `blocked` calls `onConflict()` to read again and sends nothing, so the user can recover from a failed read
 * (a duplicate read while one runs is harmless). Pass the current version of what the write sends; call `markConflict`
 * with the version the refused write sent, and only on VERSION_CONFLICT. A write that sends several versions (the member
 * and a partner, or a package or series) passes a key joining all of them, built the same way on both sides, so a read
 * that changes any one of them unblocks the press.
 *
 * `landed` is the other way to unblock: values that change identity each time a read lands (the member object `useMember`
 * holds, a counter of partner reads). `markConflict` remembers them; the block holds until every one has changed, so a
 * press cannot send before every read the conflict asked for has landed, and a change of other input (another partner, the
 * package kind) cannot lift it. A failed read changes nothing, so it leaves the block on. With `landed` the key should not
 * be a version that a landing read changes, or the first read would lift the block before the others land.
 */
export function useConflictBlock(version: number | string, landed: readonly unknown[] = []) {
  const [conflicted, setConflicted] = useState<{ key: number | string; landed: readonly unknown[] } | null>(null);
  const latest = useRef(landed);
  latest.current = landed;
  const pending = conflicted !== null && (conflicted.landed.length === 0 || conflicted.landed.some((x, i) => Object.is(x, landed[i])));
  return {
    blocked: conflicted !== null && conflicted.key === version && pending,
    markConflict: (key: number | string) => setConflicted({ key, landed: latest.current }),
  };
}
