// The appointment colour palette (plan 22, D246). Six keys travel on the wire; the hex values live in the phone.
// A user's own override wins; the default depends on the appointment kind.

export const COLOUR_KEYS = ['blue', 'teal', 'violet', 'orange', 'berry', 'graphite'] as const;
export type ColourKey = (typeof COLOUR_KEYS)[number];
export type ColourSource = 'appointment' | 'type' | 'default';

/** The colour an appointment of this kind has when its viewer has chosen nothing. */
export function defaultColourKey(kind: string): ColourKey {
  switch (kind) {
    case 'trainer_session':
      return 'blue';
    case 'couples_session':
      return 'teal';
    case 'tour':
      return 'violet';
    case 'consultant_meeting':
      return 'berry';
    default:
      return 'graphite';
  }
}

/** Precedence: the viewer's override on this appointment, then on its type, then the kind default. */
export function resolveColour(args: {
  appointmentKey: ColourKey | null;
  typeKey: ColourKey | null;
  kind: string;
}): { key: ColourKey; source: ColourSource } {
  if (args.appointmentKey !== null) return { key: args.appointmentKey, source: 'appointment' };
  if (args.typeKey !== null) return { key: args.typeKey, source: 'type' };
  return { key: defaultColourKey(args.kind), source: 'default' };
}
