// Phone-code challenge limits. Every number here is a PILOT PLACEHOLDER for the unresolved owner questions Q02
// (code lifetime, attempts and resend wait) and Q17 (hourly send caps and the rolling 24 h failed-check cap per number).
// Change them here and nowhere else.
// The WhatsApp authentication template's `code_expiration_minutes` must equal CHALLENGE_TTL_MS in minutes (D200), so
// the message never promises a longer life than the API honours.

/** How long a challenge accepts a code. */
export const CHALLENGE_TTL_MS = 5 * 60 * 1000;
/** Earliest next send for the same account and purpose. */
export const RESEND_AFTER_MS = 60 * 1000;
/** Code checks allowed per challenge; the check after the last one answers CHALLENGE_EXPIRED. */
export const MAX_ATTEMPTS = 5;
/**
 * Failed code checks per phone number in a rolling 24 hours, summed over every phone-attach challenge of every account
 * (D198). Past it the check answers RATE_LIMITED with the wait. Staff verify through phone attach like members, so their
 * failed checks are counted too.
 */
export const MAX_FAILED_CHECKS_PER_DAY = 10;
/** Sends per rolling hour, counted separately per account and per phone number (across all sessions). */
export const MAX_PER_HOUR = 5;
/**
 * The least time an issue request takes, sent or not (D181). Only registered numbers reach the code channel, so without
 * a floor the response time would tell a caller whether a number belongs to the gym.
 */
export const ISSUE_RESPONSE_FLOOR_MS = 2500;
/**
 * How long the issue request waits for the channel's send. It stays below the floor, so a slow send cannot stretch the
 * response past it; a send still running then finishes in the background.
 */
export const ISSUE_SEND_DEADLINE_MS = 2000;
/** Time kept back from the floor for the commit and the response after the send; the send waits at most for the rest. */
export const ISSUE_COMMIT_MARGIN_MS = 300;
