import { useState } from 'react';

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
 */
export function useConflictBlock(version: number | string) {
  const [conflicted, setConflicted] = useState<number | string | null>(null);
  return { blocked: conflicted === version, markConflict: setConflicted };
}
