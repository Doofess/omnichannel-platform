import { z } from 'zod';
import { parsePushTokenKey } from './notify/token-crypto.js';

const EnvSchema = z
  .object({
    API_DATABASE_URL: z.string().min(1),
    SUPABASE_URL: z.url(),
    SUPABASE_JWT_ISSUER: z.string().min(1).optional(),
    SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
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
    VERIFY_MODE: z.enum(['supabase', 'fake', 'disabled']),
    APPLE_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
  })
  .transform((e) => ({
    ...e,
    SUPABASE_JWT_ISSUER: e.SUPABASE_JWT_ISSUER ?? `${e.SUPABASE_URL.replace(/\/+$/, '')}/auth/v1`,
  }));

export type Env = z.infer<typeof EnvSchema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  return EnvSchema.parse(source);
}
