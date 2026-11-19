import { PHONE_E164 } from '@omni/api-contract';
import { z } from 'zod';
import { parsePushTokenKey } from './notify/token-crypto.js';

const REVIEW_LOGIN_LIST = z
  .array(z.strictObject({ phone_e164: z.string().regex(PHONE_E164), code: z.string().regex(/^\d{6}$/) }))
  .max(5);

export type ReviewLogin = { phone_e164: string; code: string };

const EnvSchema = z
  .object({
    API_DATABASE_URL: z.string().min(1),
    // L28: '1' turns on the Server-Timing header and one timing log line per request (phases and counts only).
    API_TIMING: z.enum(['0', '1']).optional(),
    SUPABASE_URL: z.url(),
    SUPABASE_JWT_ISSUER: z.string().min(1).optional(),
    REQUEST_DIGEST_KEY: z.string().min(32),
    // base64 of exactly 32 bytes: AES-256-GCM key for push tokens, root of the fingerprint key
    PUSH_TOKEN_KEY: z.string().refine(
      (v) => {
        try {
          parsePushTokenKey(v);
          return true;
        } catch {
          return false;
        }
      },
      { message: 'Must be base64 of exactly 32 bytes.' },
    ),
    VERIFY_MODE: z.enum(['whatsapp', 'dev', 'disabled', 'fake']),
    // base64 of at least 32 bytes: HMAC key for the stored code digests (D200). Required for whatsapp and dev;
    // disabled and fake make a random one at start-up. Unknown keys (stale values from a previous code provider) are ignored.
    VERIFY_CODE_KEY: z.string().optional(),
    // Meta WhatsApp Cloud API (D200). The three values are required when VERIFY_MODE=whatsapp; the Graph version has a default.
    WHATSAPP_ACCESS_TOKEN: z.string().optional(),
    WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
    WHATSAPP_TEMPLATE_NAME: z.string().optional(),
    WHATSAPP_GRAPH_VERSION: z.string().regex(/^v\d+\.\d+$/).default('v27.0'),
    // Set by Vercel on every deployment; the dev code sender must never run there.
    VERCEL_ENV: z.string().optional(),
    // Private object storage for profile and branch-page files (plan 16). `memory` is for tests, refused on Vercel.
    // `disabled` (the default when unset) lets the API boot without Storage: pages render without images and uploads answer 503.
    STORAGE_MODE: z.enum(['supabase', 'memory', 'disabled']).default('disabled'),
    // Server-only Supabase secret key (never sent to a client). Required when STORAGE_MODE=supabase.
    STORAGE_SECRET_KEY: z.string().optional(),
    // Server-only Supabase secret key (never sent to a client): mints desktop quick sign-in sessions (plan 23). Required
    // unless VERIFY_MODE=disabled.
    SUPABASE_SECRET_KEY: z.string().optional(),
    // Minimum Windows app version (D364): a desktop request below it, sent in x-desktop-version, answers 426 CLIENT_UPDATE_REQUIRED.
    // An empty value (a cleared Vercel variable) means no minimum, never a start-up failure.
    DESKTOP_MIN_VERSION: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z.string().regex(/^\d+\.\d+\.\d+$/).optional(),
    ),
    // Keys the digests of client IP addresses used as public-limit keys (phone sign-in). Not required, even on Vercel:
    // the staging project may run `main` as VERCEL_ENV=production and must keep booting before the owner adds it.
    // Without it a key derived from REQUEST_DIGEST_KEY is used (ipKeyFrom).
    IP_KEY: z.string().min(32).optional(),
    // Keys the digests of Windows PINs. Not required, for the same staging reason as IP_KEY; without it a key derived from
    // REQUEST_DIGEST_KEY is used (pinPepperFrom). Setting it later makes every stored PIN fail, and those people unlock
    // with the quick code, so the owner sets it before the first real member signs in.
    PIN_PEPPER: z.string().min(32).optional(),
    // Store-review logins: a JSON list of at most five {phone_e164, code}. A listed number signs in with its fixed six-digit
    // code, but only while the operator also lists it in app.review_phones and every row that holds the number is in an
    // is_demo organization (app.sign_in_review_phone_ok).
    // Parsed to the array; an empty value counts as unset. A secret: never log it, and no issue text repeats a value.
    REVIEW_LOGINS: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z
        .string()
        .transform((raw, ctx) => {
          let value: unknown;
          try {
            value = JSON.parse(raw);
          } catch {
            value = undefined;
          }
          const parsed = REVIEW_LOGIN_LIST.safeParse(value);
          if (!parsed.success) {
            ctx.addIssue({ code: 'custom', message: 'REVIEW_LOGINS must be a JSON list of a phone and a six-digit code' });
            return z.NEVER;
          }
          return parsed.data;
        })
        .optional(),
    ),
  })
  .superRefine((e, ctx) => {
    if (e.VERIFY_MODE === 'whatsapp' || e.VERIFY_MODE === 'dev') {
      const key = e.VERIFY_CODE_KEY;
      const ok = key !== undefined && /^[A-Za-z0-9+/]+={0,2}$/.test(key) && Buffer.from(key, 'base64').length >= 32;
      if (!ok) {
        ctx.addIssue({
          code: 'custom',
          path: ['VERIFY_CODE_KEY'],
          message: `VERIFY_CODE_KEY (base64 of at least 32 bytes) is required when VERIFY_MODE=${e.VERIFY_MODE}`,
        });
      }
    }
    if (e.VERIFY_MODE !== 'disabled' && (e.SUPABASE_SECRET_KEY === undefined || e.SUPABASE_SECRET_KEY === '')) {
      ctx.addIssue({
        code: 'custom',
        path: ['SUPABASE_SECRET_KEY'],
        message: `SUPABASE_SECRET_KEY is required when VERIFY_MODE=${e.VERIFY_MODE}`,
      });
    }
    if (e.VERIFY_MODE === 'whatsapp') {
      for (const name of ['WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_TEMPLATE_NAME'] as const) {
        if (e[name] === undefined || e[name] === '') {
          ctx.addIssue({ code: 'custom', path: [name], message: `${name} is required when VERIFY_MODE=whatsapp` });
        }
      }
    }
    if (e.VERIFY_MODE === 'dev' && e.VERCEL_ENV !== undefined && e.VERCEL_ENV !== '') {
      ctx.addIssue({ code: 'custom', path: ['VERIFY_MODE'], message: 'VERIFY_MODE=dev is refused on a Vercel deployment' });
    }
    if (e.STORAGE_MODE === 'supabase' && (e.STORAGE_SECRET_KEY === undefined || e.STORAGE_SECRET_KEY === '')) {
      ctx.addIssue({
        code: 'custom',
        path: ['STORAGE_SECRET_KEY'],
        message: 'STORAGE_SECRET_KEY is required when STORAGE_MODE=supabase',
      });
    }
    if (e.STORAGE_MODE === 'memory' && e.VERCEL_ENV !== undefined && e.VERCEL_ENV !== '') {
      ctx.addIssue({ code: 'custom', path: ['STORAGE_MODE'], message: 'STORAGE_MODE=memory is refused on a Vercel deployment' });
    }
  })
  .transform((e) => ({
    ...e,
    SUPABASE_JWT_ISSUER: e.SUPABASE_JWT_ISSUER ?? `${e.SUPABASE_URL.replace(/\/+$/, '')}/auth/v1`,
  }));

export type Env = z.infer<typeof EnvSchema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  return EnvSchema.parse(source);
}
