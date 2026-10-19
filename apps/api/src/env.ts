import { z } from 'zod';

const EnvSchema = z
  .object({
    API_DATABASE_URL: z.string().min(1),
    SUPABASE_URL: z.url(),
    SUPABASE_JWT_ISSUER: z.string().min(1).optional(),
    SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
    REQUEST_DIGEST_KEY: z.string().min(32),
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
