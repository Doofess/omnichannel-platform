import type { Member } from '@omni/api-contract';
import { formatPhone } from '@omni/client-core';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { failureOf, useFailureText, type Failure } from '../app/failure';
import { useT } from '../app/Providers';
import { Banner } from '../ui/Banner';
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
}: {
  branchId: string;
  role: ActingRole;
  value: Member | null;
  onChange: (member: Member) => void;
  trainerId?: string | null | undefined;
  disabledReason?: ((m: Member) => string | null) | undefined;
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
  const echo = useRef<string | null>(null);

  useEffect(() => {
    const id = setTimeout(() => setSearch(text.trim()), DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [text]);

  useEffect(() => {
    seq.current += 1;
    const mine = seq.current;
    // The text a pick wrote back into the box is not a new search.
    if (search === '' || search === echo.current) {
      setMembers(null);
      setFailure(null);
      return;
    }
    void fetchMembers(branchId, role, { search, ...(trainerId ? { assigned_trainer_id: trainerId } : {}) }).then((r) => {
      if (mine !== seq.current) return;
      setFailure(failureOf(r));
      setMembers(r.ok ? r.data.data : []);
      setActive(-1);
      setOpen(true);
    });
    return () => {
      seq.current += 1;
    };
  }, [branchId, role, search, trainerId]);

  const pick = (m: Member) => {
    if (reasonOf(m) !== null) return;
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
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        onKeyDown={onKey}
      />
      {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
      <ul id={listId} role="listbox" className="member-list" hidden={!open || members === null}>
        {members !== null && list.length === 0 && !failure ? <li className="member-empty">{t('appointments.noMembers')}</li> : null}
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
