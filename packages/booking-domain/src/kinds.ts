export type AppointmentKind = 'trainer_session' | 'consultant_meeting' | 'couples_session';
export type PackageKind = 'personal' | 'couples';

/** True for kinds that spend a workout: trainer sessions and couples sessions. */
export function isWorkoutKind(kind: AppointmentKind): boolean {
  return kind === 'trainer_session' || kind === 'couples_session';
}

/** The package kind that funds the appointment kind; a consultant meeting has none. */
export function packageKindFor(kind: AppointmentKind): PackageKind | null {
  switch (kind) {
    case 'trainer_session':
      return 'personal';
    case 'couples_session':
      return 'couples';
    case 'consultant_meeting':
      return null;
  }
}
