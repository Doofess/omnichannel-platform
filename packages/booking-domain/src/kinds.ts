export type AppointmentKind = 'trainer_session' | 'consultant_meeting' | 'couples_session';
export type PackageKind = 'personal' | 'couples' | 'counselling';

/** True for kinds that spend a workout: trainer sessions and couples sessions. */
export function isWorkoutKind(kind: AppointmentKind): boolean {
  return kind === 'trainer_session' || kind === 'couples_session';
}

/** True for kinds that debit a package: all three. A consultant meeting spends a counselling session, not a workout. */
export function isFundedKind(kind: AppointmentKind): boolean {
  return packageKindFor(kind) !== null;
}

/** The package kind that funds the appointment kind. */
export function packageKindFor(kind: AppointmentKind): PackageKind | null {
  switch (kind) {
    case 'trainer_session':
      return 'personal';
    case 'couples_session':
      return 'couples';
    case 'consultant_meeting':
      return 'counselling';
  }
}
