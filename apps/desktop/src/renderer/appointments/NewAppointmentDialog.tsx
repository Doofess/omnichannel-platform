import { useEffect, useMemo, useState } from 'react';
import { Temporal } from 'temporal-polyfill';
import type { AppointmentType, Tour } from '@omni/api-contract';
import type { PlainDate } from '@omni/client-core';
import { TourDialog } from '../tours/TourDialog';
import { BookDialog, typesForRole, type BookDialogProps, type BookInitial } from './BookDialog';
import { offersTour, sortTypes } from './choices';
import { fetchAppointmentTypes } from './api';

export type NewAppointmentDialogProps = Omit<BookDialogProps, 'open' | 'initialTypeId' | 'tourOffered' | 'onTour' | 'onTypesLoaded'> & {
  /** Which form opens first: the booking form (default) or the new-tour form. */
  start?: 'book' | 'tour' | undefined;
  /** The receptionist the tour form opens with. */
  tourGiverId?: string | undefined;
  onTourDone: (tour: Tour) => void;
  onTourConflict?: (() => void) | undefined;
};

/** The date input's text as a day, or undefined when it is not one. */
function dayOf(text: string): PlainDate | undefined {
  try {
    return Temporal.PlainDate.from(text);
  } catch {
    return undefined;
  }
}

type Mode ={ form: 'book'; initial: BookInitial | undefined; typeId: string | undefined } | { form: 'tour'; date: string | undefined };

/**
 * The new-appointment dialog (D449, D450): the booking form and the new-tour form share one type field on top, and
 * choosing Tour (or another type) swaps one form for the other on the same day. Only one of them is mounted at a time,
 * and closing leaves in one step from either. Mount it while it is open.
 */
export function NewAppointmentDialog({ start = 'book', tourGiverId, onTourDone, onTourConflict, ...book }: NewAppointmentDialogProps) {
  const { branchId, role, staff, ownStaffId, onClose } = book;
  const [mode, setMode] = useState<Mode>(start === 'tour' ? { form: 'tour', date: undefined } : { form: 'book', initial: book.initial, typeId: undefined });

  // The session types for the tour form's type field: the booking form hands over the list it read; a dialog that starts
  // on the tour form reads it here. A failed read leaves Tour alone.
  const [types, setTypes] = useState<AppointmentType[] | null>(null);
  const tourForm = mode.form === 'tour';
  useEffect(() => {
    if (!tourForm || types !== null) return;
    let live = true;
    void fetchAppointmentTypes(branchId, role).then((r) => {
      if (live) setTypes(r.ok ? r.data : []);
    });
    return () => {
      live = false;
    };
  }, [tourForm, types, branchId, role]);
  const offered = useMemo(() => sortTypes(typesForRole(types ?? [], role, staff)), [types, role, staff]);

  if (mode.form === 'tour') {
    return (
      <TourDialog
        branchId={branchId}
        role={role}
        staff={staff}
        ownStaffId={ownStaffId}
        tourGiverId={tourGiverId}
        initialDate={mode.date}
        types={offered}
        onType={(typeId, date) => {
          // The date field may be empty or half typed: the booking form then opens on its own first day.
          const day = dayOf(date);
          setMode({ form: 'book', initial: day ? { date: day } : undefined, typeId });
        }}
        onDone={onTourDone}
        onConflict={onTourConflict}
        onClose={onClose}
      />
    );
  }
  return (
    <BookDialog
      open
      {...book}
      initial={mode.initial}
      initialTypeId={mode.typeId}
      onTypesLoaded={setTypes}
      // A tour is for a guest: a form opened for a member (the member page) offers none.
      tourOffered={offersTour(staff) && !book.member}
      onTour={(date: PlainDate | undefined) => setMode({ form: 'tour', date: date?.toString() })}
    />
  );
}
