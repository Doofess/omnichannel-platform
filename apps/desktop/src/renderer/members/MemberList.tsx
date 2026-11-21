import type { Member } from '@omni/api-contract';
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { failureOf, useFailureText, type Failure } from '../app/failure';
import { useT } from '../app/Providers';
import { useExpiryReload } from '../branch/useBranch';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Spinner';
import { fetchMembers } from '../appointments/api';
import { memberPhotos, type ActingRole } from './api';
import { keepMemberList, memberListGeneration, memberListKey, readMemberList, removeMemberList } from './listCache';
import { MemberCard, type MemberPhotoEntry } from './MemberCard';

const DEBOUNCE_MS = 250;
/** The photos call takes at most 50 ids. */
const PHOTO_IDS = 50;
/** How long an id waits after it was asked before it is asked again (as on the phone, `PHOTO_RECHECK_NANOS`). */
const PHOTO_RECHECK_MS = 60_000;

/**
 * The members list (phone `MembersScreen`). A trainer's list opens narrowed to their own trainees with a switch for
 * everyone; every other role lists everyone. The typed text is sent 250 ms after the last key. Arrow keys move,
 * Enter opens; an inactive member is listed and marked (D098) and can still be opened.
 */
export function MemberList({
  accountId,
  branchId,
  role,
  ownStaffId,
  selectedId,
  fresh,
  inactiveFilter = false,
  refreshKey = 0,
  onPick,
}: {
  /** With the branch and role, keys the kept opening list; without it nothing is kept. */
  accountId?: string | null | undefined;
  branchId: string;
  role: ActingRole;
  ownStaffId: string | null | undefined;
  selectedId: string | null;
  /** The member as the page beside the list last read it; its row is replaced so a write shows at once. */
  fresh?: Member | null | undefined;
  /** Shows the "inactive only" switch (the acting role holds `members.activity`, D345). */
  inactiveFilter?: boolean | undefined;
  /** A changed value reads the list again (after a registration or a membership write). */
  refreshKey?: number | undefined;
  onPick: (member: Member) => void;
}) {
  const t = useT();
  const failureText = useFailureText();
  const listId = useId();
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [all, setAll] = useState(false);
  const [inactiveOnly, setInactiveOnly] = useState(false);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [paging, setPaging] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [active, setActive] = useState(-1);
  const seq = useRef(0);
  const [photos, setPhotos] = useState<Record<string, MemberPhotoEntry>>({});
  // When the photos call was made for each id (answered or in flight, on the monotonic clock); a failed call takes its ids
  // back out. Every id is asked again after PHOTO_RECHECK_MS, at the next change of the list, so a photo set, replaced or
  // removed after the list loaded shows up.
  const askedPhotos = useRef(new Map<string, number>());

  useEffect(() => {
    const id = setTimeout(() => setSearch(text.trim()), DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [text]);

  // A trainer sees their trainees until All is on; with no own staff id yet there is nothing to ask for.
  const narrowed = role === 'trainer' && !all;
  const trainerId = narrowed ? (ownStaffId ?? null) : null;
  const waiting = narrowed && trainerId === null;

  const query = {
    ...(trainerId ? { assigned_trainer_id: trainerId } : {}),
    ...(search ? { search } : {}),
    ...(inactiveFilter && inactiveOnly ? { active: false } : {}),
  };
  const queryKey = JSON.stringify(query);
  // Only the opening query is kept: no search text, a trainer's own trainees (or everyone for other roles), inactive filter off.
  const opening = !search && !(role === 'trainer' && all) && !(inactiveFilter && inactiveOnly);
  const keptKey = accountId && opening ? memberListKey(accountId, branchId, role) : null;
  // Whose rows are on screen: another account, branch or acting role never sees them while its own answer is out (D380).
  const owner = `${accountId ?? ''}|${branchId}|${role}`;
  const shownFor = useRef(owner);
  // The list (owner and query) the rows on screen belong to; a re-run for the same list (an edit's refresh) keeps them instead of the kept copy.
  const shownList = useRef<string | null>(null);
  const rowsOf = `${owner}|${queryKey}`;

  useEffect(() => {
    if (shownFor.current !== owner) {
      shownFor.current = owner;
      shownList.current = null;
      askedPhotos.current = new Map();
      setPhotos({});
      setMembers(null);
    }
    if (waiting) {
      // Nothing is asked for until the own staff id is known, so no refresh is under way.
      setRefreshing(false);
      return;
    }
    const mine = ++seq.current;
    const kept = keptKey ? readMemberList(keptKey) : undefined;
    const startedIn = memberListGeneration();
    setFailure(null);
    setNext(null);
    setPaging(false);
    setRefreshing(kept !== undefined);
    if (kept && shownList.current !== rowsOf) {
      setMembers(kept);
      shownList.current = rowsOf;
    }
    void fetchMembers(branchId, role, query).then((r) => {
      if (mine !== seq.current) return;
      setRefreshing(false);
      setFailure(failureOf(r));
      // A failed refresh keeps the kept rows (offline, timeout, 408, 429, 5xx); a refusal (other 4xx) drops them and the
      // kept entry; without any kept rows it shows an empty list as before.
      if (r.ok) {
        setMembers(r.data.data);
        shownList.current = rowsOf;
        if (keptKey) keepMemberList(keptKey, r.data.data, startedIn);
      } else {
        const s = 'problem' in r ? r.problem.status : 0;
        if (s >= 400 && s < 500 && s !== 408 && s !== 429) {
          if (keptKey) removeMemberList(keptKey);
          setMembers([]);
        } else if (!kept) setMembers([]);
      }
      setNext(r.ok && r.data.page?.has_more ? (r.data.page.next_cursor ?? null) : null);
      setActive(-1);
    });
    return () => {
      seq.current += 1;
    };
  }, [branchId, role, queryKey, waiting, refreshKey, keptKey, owner]);

  // A newer read of one member replaces its row; whether it still belongs in the query is settled by the next read.
  useEffect(() => {
    if (!fresh) return;
    setMembers((prev) => (prev?.some((m) => m.id === fresh.id) ? prev.map((m) => (m.id === fresh.id ? fresh : m)) : prev));
  }, [fresh]);

  // The next page of the same query; a changed query bumps seq, so a late page is dropped.
  const loadMore = async () => {
    if (!next) return;
    const mine = ++seq.current;
    setRefreshing(false);
    setPaging(true);
    const r = await fetchMembers(branchId, role, { ...query, cursor: next });
    if (mine !== seq.current) return;
    setPaging(false);
    setFailure(failureOf(r));
    if (r.ok) {
      setMembers((prev) => [...(prev ?? []), ...r.data.data]);
      setNext(r.data.page?.has_more ? (r.data.page.next_cursor ?? null) : null);
    }
  };

  // Photos (D471): one call per loaded page for the ids not asked yet or asked a minute ago, 50 at most per call. An answered
  // call is the truth for its ids: one it does not name loses its picture. A failed call changes nothing on screen and takes
  // its ids back out, so the next change of the list asks again; the list itself is never affected.
  const askPhotos = useCallback(
    (ids: string[]) => {
      for (let i = 0; i < ids.length; i += PHOTO_IDS) {
        const chunk = ids.slice(i, i + PHOTO_IDS);
        const forOwner = shownFor.current;
        const asked = askedPhotos.current;
        const at = performance.now();
        for (const id of chunk) asked.set(id, at);
        void memberPhotos(branchId, chunk, role).then(
          (r) => {
            if (forOwner !== shownFor.current || asked !== askedPhotos.current) return;
            if (!r.ok) {
              for (const id of chunk) asked.delete(id);
              return;
            }
            setPhotos((prev) => {
              const next = { ...prev };
              for (const id of chunk) delete next[id];
              return { ...next, ...Object.fromEntries(r.data.data.map((p) => [p.member_id, p])) };
            });
          },
          () => {
            for (const id of chunk) asked.delete(id);
          },
        );
      }
    },
    [branchId, role],
  );
  useEffect(() => {
    if (!members) return;
    const now = performance.now();
    const unasked = members.map((m) => m.id).filter((id) => {
      const at = askedPhotos.current.get(id);
      return at === undefined || now - at >= PHOTO_RECHECK_MS;
    });
    if (unasked.length > 0) askPhotos(unasked);
  }, [members, askPhotos]);
  // A link the storage no longer honours: read the photos of the rows on screen again (at most once per cooldown).
  const photoExpired = useExpiryReload(
    useCallback(() => {
      askedPhotos.current = new Map();
      if (members) askPhotos(members.map((m) => m.id));
    }, [members, askPhotos]),
  );

  const list = waiting ? [] : (members ?? []);
  const optionId = (i: number) => `${listId}-${i}`;
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (list.length === 0) return;
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((a) => (a < 0 ? (step === 1 ? 0 : list.length - 1) : (a + step + list.length) % list.length));
    } else if (e.key === 'Enter') {
      const m = list[active];
      if (m) {
        e.preventDefault();
        onPick(m);
      }
    }
  };

  return (
    <div className="ml">
      <div className="ml-tools">
        <input
          type="search"
          className="field-input"
          aria-label={t('appointments.memberSearch')}
          placeholder={t('appointments.memberSearch')}
          autoComplete="off"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
        />
        {role === 'trainer' ? (
          <label className="ml-all">
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
            <span>{t('members.allMembers')}</span>
          </label>
        ) : null}
        {inactiveFilter ? (
          <label className="ml-all ml-inactive">
            <input type="checkbox" data-testid="members-inactive" checked={inactiveOnly} onChange={(e) => setInactiveOnly(e.target.checked)} />
            <span>{t('members.inactiveOnly')}</span>
          </label>
        ) : null}
      </div>
      {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
      <div className="ml-status">
        {refreshing && members !== null ? (
          <p role="status" className="ml-refreshing">
            <Spinner size={14} />
            {t('members.refreshing')}
          </p>
        ) : null}
      </div>
      {members === null && !waiting && !failure ? <Spinner /> : null}
      {members !== null && list.length === 0 && !failure ? <p className="appt-note">{t('appointments.noMembers')}</p> : null}
      <ul
        role="listbox"
        className="ml-list"
        tabIndex={0}
        aria-label={t('members.title')}
        aria-activedescendant={active >= 0 ? optionId(active) : undefined}
        onKeyDown={onKey}
      >
        {list.map((m, i) => (
          <li
            key={m.id}
            id={optionId(i)}
            role="option"
            aria-selected={m.id === selectedId}
            data-active={i === active || undefined}
            data-inactive={!m.active || undefined}
            data-member-id={m.id}
            className="ml-option"
            onClick={() => onPick(m)}
          >
            <MemberCard member={m} photo={photos[m.id]} onPhotoExpired={photoExpired} />
          </li>
        ))}
      </ul>
      {next ? (
        <Button variant="secondary" busy={paging} onClick={() => void loadMore()}>
          {t('appointments.loadMore')}
        </Button>
      ) : null}
    </div>
  );
}
