import { DomainError } from '@omni/booking-domain';
import { createApp } from './app.js';
import { parseEnv } from './env.js';

// Vercel entry. Tasks 4, 5 and 7 replace the placeholder deps with the real ones.
export default createApp({
  env: parseEnv(process.env),
  db: {},
  verifyJwt: async () => {
    throw new DomainError('UNAUTHENTICATED');
  },
  verify: {},
});
