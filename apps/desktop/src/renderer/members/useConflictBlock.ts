import { useState } from 'react';

/**
 * After a VERSION_CONFLICT the dialog asks the page to read the member again (`onConflict`) and must not send until that
 * read has supplied a newer version: a press during the read, or after it failed, would send the old version and meet
 * another VERSION_CONFLICT. `blocked` holds while the member's version is the one that conflicted; the page keeps showing
 * the last member until the new read arrives, so a failed read leaves the dialog blocked. The button stays enabled: a
 * press while `blocked` calls `onConflict()` to read again and sends nothing, so the user can recover from a failed read
 * (a duplicate read while one runs is harmless). Pass the member's current version; call `markConflict` with the version
 * the refused write sent.
 */
export function useConflictBlock(version: number) {
  const [conflicted, setConflicted] = useState<number | null>(null);
  return { blocked: conflicted === version, markConflict: setConflicted };
}
