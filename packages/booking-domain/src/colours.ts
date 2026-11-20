// The appointment colour palette (plan 22, D246; eleven keys since D469). The keys travel on the wire in picker
// order; the hex values live in the apps. A user's own override wins; the default depends on the appointment kind.

export const COLOUR_KEYS = [
  'blue', 'navy', 'petrol', 'teal', 'green', 'brown', 'orange', 'pink', 'berry', 'violet', 'graphite',
] as const;
export type ColourKey = (typeof COLOUR_KEYS)[number];
/** The trainer-only layer (D469): a trainer's colour for a trainee, or for a couple of their trainees. */
export type TraineeSource = 'trainee' | 'couple';
export type ColourSource = 'appointment' | TraineeSource | 'type' | 'default';
export type TraineeLayer = { key: ColourKey; source: TraineeSource };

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

/**
 * The trainer-only layer for one appointment, or null (D469). Only a session the viewer gives while acting as
 * trainer takes it: a personal session takes the trainee's colour, a couples session the couple's colour and
 * never a partner's trainee colour. Consultant meetings, tours and every other kind take none.
 */
export function traineeColour(args: {
  kind: string;
  viewerGivesIt: boolean;
  memberKey: ColourKey | null;
  coupleKey: ColourKey | null;
}): TraineeLayer | null {
  if (!args.viewerGivesIt) return null;
  if (args.kind === 'trainer_session') return args.memberKey === null ? null : { key: args.memberKey, source: 'trainee' };
  if (args.kind === 'couples_session') return args.coupleKey === null ? null : { key: args.coupleKey, source: 'couple' };
  return null;
}

/**
 * Precedence: the viewer's override on this appointment, then the trainee or couple colour (D469), then the
 * viewer's override on its type, then the kind default. An omitted trainee layer is none.
 */
export function resolveColour(args: {
  appointmentKey: ColourKey | null;
  trainee?: TraineeLayer | null;
  typeKey: ColourKey | null;
  kind: string;
}): { key: ColourKey; source: ColourSource } {
  if (args.appointmentKey !== null) return { key: args.appointmentKey, source: 'appointment' };
  if (args.trainee) return { key: args.trainee.key, source: args.trainee.source };
  if (args.typeKey !== null) return { key: args.typeKey, source: 'type' };
  return { key: defaultColourKey(args.kind), source: 'default' };
}
