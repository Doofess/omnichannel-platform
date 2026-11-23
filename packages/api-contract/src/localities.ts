import { z } from 'zod';

/**
 * The staff home address (D507) and the list of Israeli localities it is picked from. `HomeAddress` is what a read
 * carries: the country is `IL` exactly when a city is set, and the city's names come with its code so that a client
 * needs no second request. A saved address with a street and no city (written before the city existed) reads with
 * `city_code` null and the street set.
 */
export const HomeAddress = z.object({
  country: z.string().nullable(),
  city_code: z.number().int().nullable(),
  city_he: z.string().nullable(),
  city_en: z.string().nullable(),
  street: z.string().nullable(),
  house_number: z.string().nullable(),
});
export type HomeAddress = z.output<typeof HomeAddress>;

/** One row of the government list (the code is its own); `name_en` is null where the list has none worth showing. */
export const Locality = z.object({
  code: z.number().int(),
  name_he: z.string(),
  name_en: z.string().nullable(),
});
export type Locality = z.output<typeof Locality>;

/** `GET /localities`: the whole list, fetched once and filtered on the device. */
export const Localities = z.object({ localities: z.array(Locality) });
export type Localities = z.output<typeof Localities>;
