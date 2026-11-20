import { z } from 'zod';
import { COLOUR_KEYS } from '@omni/booking-domain';

// Personal appointment colours (plan 22). Requests are strict; the viewer's colours never reach another viewer (D210).

export const ColourKeySchema = z.enum(COLOUR_KEYS);
export type ColourKeyWire = z.output<typeof ColourKeySchema>;

export const AppointmentColourSchema = z.object({
  key: ColourKeySchema,
  source: z.enum(['appointment', 'trainee', 'couple', 'type', 'default']),
  /**
   * The colour the block has without the viewer's own pick for this appointment: the trainee or couple colour, the
   * type colour or the kind default. Equal to `key` unless `source` is `appointment`. Optional for an older server.
   */
  inherited: ColourKeySchema.optional(),
});
export type AppointmentColour = z.output<typeof AppointmentColourSchema>;

/** A trainer's private colour for a trainee or a couple (D469); `null` means none is set. */
export const TraineeColourSchema = z.object({ key: ColourKeySchema.nullable() });
export type TraineeColour = z.output<typeof TraineeColourSchema>;

export const MyColoursResponseSchema = z.object({
  types: z.array(
    z.object({
      appointment_type_id: z.string().uuid(),
      kind: z.string(),
      name_he: z.string(),
      name_en: z.string().nullable(),
      colour: AppointmentColourSchema,
    }),
  ),
});
export type MyColoursResponse = z.output<typeof MyColoursResponseSchema>;

/** `null` clears the override. */
export const SetColourBodySchema = z.object({ colour_key: ColourKeySchema.nullable() }).strict();
export type SetColourBody = z.output<typeof SetColourBodySchema>;
