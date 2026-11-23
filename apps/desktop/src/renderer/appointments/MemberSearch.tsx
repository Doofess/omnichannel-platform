import type { Member } from '@omni/api-contract';
import { formatPhone } from '@omni/client-core';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { failureOf, useFailureText, type Failure } from '../app/failure';
import { useT } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { RequiredMark } from '../ui/RequiredMark';
import { fetchMembers, type ActingRole } from './api';
import './appointments.css';

const DEBOUNCE_MS = 250;


/**
 * Finds the member to book for. An ARIA combobox over `members({ search })`: the typed text is sent 250 ms after the
 * last key (nothing is sent for empty text); Arrow keys move, Enter picks, Esc closes the list. `trainerId` narrows the
 * list to that trainer's members. A member with a `disabledReason` is listed with that word and cannot be picked; by
 * default that is an inactive member (D098).
 */
export function MemberSearch({
  branchId,
  role,
  value,
  onChange,
  trainerId,
  disabledReason,
  withWorkouts,
  listWhenEmpty,
  emptyHint,
  autoFocus,
  required,
}: {
  branchId: string;
  role: ActingRole;
  value: Member | null;
  onChange: (member: Member) => void;
  trainerId?: string | null | undefined;
  disabledReason?: ((m: Member) => string | null) | undefined;
  /** Lists only members with workouts left (`with_workouts`, D472). */
  withWorkouts?: boolean | undefined;
  /** Empty text lists the members too, and the list opens on focus. */
  listWhenEmpty?: boolean | undefined;
  /** Shown under "No results" when the list is empty. */
  emptyHint?: string | undefined;
  /** Focus the field when it or its dialog opens; with `listWhenEmpty` the list shows at once (D472, the trainer's member-first form). */
  autoFocus?: boolean | undefined;
  /** The red star on the label (D503). */
  required?: boolean | undefined;
}) {
  const t = useT();
  const reasonOf = disabledReason ?? ((m: Member) => (!m.active || !m.bookable ? t('appointments.memberInactive') : null));
  const failureText = useFailureText();
  const listId = useId();
  const [text, setText] = useState(value?.display_name ?? '');
  const [search, setSearch] = useState('');
  const [members, setMembers] = useState<Member[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const seq = useRef(0);
  // A member given at mount (the member page) is already in the box; that text is not a search.
  const echo = useRef<string | null>(value ? value.display_name.trim() : null);
  // Set by the first edit after a pick; the next settled term is then read again even when it did not change.
  const rereadDue = useRef(false);
  const [reread, setReread] = useState(0);

  useEffect(() => {
    const id = setTimeout(() => {
      setSearch(text.trim());
      if (rereadDue.current) {
        rereadDue.current = false;
        setReread((n) => n + 1);
      }
    }, DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [text]);

  useEffect(() => {
    seq.current += 1;
    const mine = seq.current;
    // The text a pick wrote back into the box is not a new search.
    if ((search === '' && !listWhenEmpty) || search === echo.current) {
      setMembers(null);
      setFailure(null);
      return;
    }
    void fetchMembers(branchId, role, {
      ...(search ? { search } : {}),
      ...(trainerId ? { assigned_trainer_id: trainerId } : {}),
      ...(withWorkouts ? { with_workouts: true } : {}),
    }).then((r) => {
      if (mine !== seq.current) return;
      setFailure(failureOf(r));
      setMembers(r.ok ? r.data.data : []);
      setActive(-1);
      if (search !== '') setOpen(true);
    });
    return () => {
      seq.current += 1;
    };
  }, [branchId, role, search, trainerId, withWorkouts, listWhenEmpty, reread]);

  const pick = (m: Member) => {
    if (reasonOf(m) !== null) return;
    // Nothing read before the pick shows again: a read still on its way is dropped and the list goes, so the arrow keys
    // cannot bring back a copy from before a change made in the form (a consultant assigned there, issue 48).
    seq.current += 1;
    setMembers(null);
    echo.current = m.display_name.trim();
    setText(m.display_name);
    setOpen(false);
    onChange(m);
  };

  const list = members ?? [];
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (list.length === 0) return;
      e.preventDefault();
      setOpen(true);
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((a) => (a + step + list.length) % list.length);
    } else if (e.key === 'Enter') {
      const m = list[active];
      if (open && m) {
        e.preventDefault();
        pick(m);
      }
    } else if (e.key === 'Escape' && open) {
      e.stopPropagation();
      setOpen(false);
    }
  };

  const optionId = (i: number) => `${listId}-${i}`;
  return (
    <div className="field member-search">
      <label htmlFor={`${listId}-input`} className="field-label">
        {t('appointments.memberSearch')}
        {required ? <RequiredMark /> : null}
      </label>
      <input
        id={`${listId}-input`}
        className="field-input"
        role="combobox"
        aria-expanded={open && members !== null}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
        autoComplete="off"
        autoFocus={autoFocus}
        data-autofocus={autoFocus ? '' : undefined}
        value={text}
        onChange={(e) => {
          if (echo.current !== null) {
            // The first edit after a pick: the members may have changed since the last read (a consultant assigned in
            // the booking form meanwhile), so the settled term is read again even when the same term is typed back, as
            // the phone does after an assignment. Only a pick's own write-back skips the search (issue 48).
            echo.current = null;
            rereadDue.current = true;
          }
          setText(e.target.value);
          setOpen(true);
        }}
        onKeyDown={onKey}
        onFocus={() => {
          if (listWhenEmpty) setOpen(true);
        }}
      />
      {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
      <ul id={listId} role="listbox" className="member-list" hidden={!open || members === null}>
        {members !== null && list.length === 0 && !failure ? (
          <li className="member-empty">
            <span>{t('appointments.noMembers')}</span>
            {emptyHint ? <span>{emptyHint}</span> : null}
          </li>
        ) : null}
        {list.map((m, i) => {
          const reason = reasonOf(m);
          const off = reason !== null;
          return (
            <li
              key={m.id}
              id={optionId(i)}
              role="option"
              aria-selected={value?.id === m.id}
              aria-disabled={off || undefined}
              data-active={i === active || undefined}
              className="member-option"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(m)}
            >
              <span className="member-name">{m.display_name}</span>
              <bdi dir="ltr" className="member-phone">
                {formatPhone(m.phone_e164)}
              </bdi>
              {off ? <span className="member-tag">{reason}</span> : null}
              {!off && m.credit ? <span className="member-tag">{t('appointments.workoutsLeft', { n: m.credit.available })}</span> : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
