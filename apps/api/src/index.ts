import { DomainError } from '@omni/booking-domain';
import { createApp } from './app.js';
import { createDb } from './db/client.js';
import { parseEnv } from './env.js';

const env = parseEnv(process.env);

// Vercel entry. Tasks 5 and 7 replace the placeholder verifier and SMS client with the real ones.
export default createApp({
  env,
  db: createDb(env.API_DATABASE_URL),
  verifyJwt: async () => {
    throw new DomainError('UNAUTHENTICATED');
  },
  verify: {},
});
