import { z } from 'zod';
import { parsePushTokenKey } from './notify/token-crypto.js';

const EnvSchema = z
  .object({
    API_DATABASE_URL: z.string().min(1),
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
    VERIFY_MODE: z.enum(['twilio', 'dev', 'disabled', 'fake']),
    TWILIO_ACCOUNT_SID: z.string().min(1).optional(),
    TWILIO_AUTH_TOKEN: z.string().min(1).optional(),
    TWILIO_VERIFY_SERVICE_SID: z.string().min(1).optional(),
    // Set by Vercel on every deployment; the dev SMS client must never run there.
    VERCEL_ENV: z.string().optional(),
    APPLE_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
  })
  .superRefine((e, ctx) => {
    if (e.VERIFY_MODE === 'twilio') {
      for (const key of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_VERIFY_SERVICE_SID'] as const) {
        if (e[key] === undefined) ctx.addIssue({ code: 'custom', path: [key], message: `${key} is required when VERIFY_MODE=twilio` });
      }
    }
    if (e.VERIFY_MODE === 'dev' && e.VERCEL_ENV !== undefined && e.VERCEL_ENV !== '') {
      ctx.addIssue({ code: 'custom', path: ['VERIFY_MODE'], message: 'VERIFY_MODE=dev is refused on a Vercel deployment' });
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
