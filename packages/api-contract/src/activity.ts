import { z } from 'zod';
import { CreditRequest } from './credit-requests.js';
import { Notification } from './responses.js';

// The Activity feed (S17, S34, D529): the reader's notices and the credit requests the acting role may see, newest first.
// A notice about a visible request is folded into that request's row (its unread ids are `notice_ids`). The item is
// flat, not a union: `type` says which of `notice` and `request` is set, and `id` is that notice's or request's id.

export const ACTIVITY_FILTERS = ['all', 'unread', 'requests'] as const;

/** Every value is text on the wire; the API checks the range of `limit` and the cursor itself. */
export const ActivityQuery = z.strictObject({
  filter: z.enum(ACTIVITY_FILTERS, { error: 'Must be all, unread or requests.' }).optional(),
  cursor: z.string().optional(),
  limit: z.string().regex(/^[0-9]{1,4}$/, 'Must be an integer.').optional(),
});
export type ActivityQuery = z.output<typeof ActivityQuery>;

export const ActivityItem = z.object({
  type: z.enum(['notice', 'request']),
  id: z.string(),
  at: z.string(),
  attention: z.boolean(),
  notice: Notification.nullable(),
  request: CreditRequest.nullable(),
  notice_ids: z.array(z.string()),
});
export type ActivityItem = z.output<typeof ActivityItem>;

/** The rows that need the reader, at most 100 (the apps show 99+). */
export const ActivityCount = z.object({ count: z.number().int() });
export type ActivityCount = z.output<typeof ActivityCount>;
