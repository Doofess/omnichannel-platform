import { z } from 'zod';

// Israeli holidays and memorial days, display only (plan 22, D212). Names come from the strings catalog by key.

const CivilDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const ObservanceSchema = z.object({
  key: z.string(),
  starts_on: CivilDate,
  ends_on: CivilDate,
  shift: z.enum(['none', 'later', 'earlier']),
  show_hebrew_date: z.boolean(),
});
export type Observance = z.output<typeof ObservanceSchema>;

export const ObservancesResponseSchema = z.object({ observances: z.array(ObservanceSchema) });
export type ObservancesResponse = z.output<typeof ObservancesResponseSchema>;
