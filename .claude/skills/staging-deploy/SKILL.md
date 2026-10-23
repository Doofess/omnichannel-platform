---
name: staging-deploy
description: Push merged migrations to the gymbro-staging Supabase project and deploy the API from main to gymbro-api-staging on Vercel, then smoke-test it. Run only when the user types /staging-deploy.
disable-model-invocation: true
---

# Deploy main to staging

Staging is Supabase project `gymbro-staging` (ref `gjfthqplmcusedzpkcka`) and Vercel project `gymbro-api-staging`, at `https://gymbro-api-staging.vercel.app`. See `docs/INFRASTRUCTURE.md`. Run every step from the main checkout, `C:\dev\omnichannel-platform`, on an up-to-date `main`. Stop and report at the first unexpected result. Never deploy a feature branch to production.

1. **Check the checkout.** `git switch main && git pull --ff-only`, then `git status --short` must print nothing. Note `git rev-parse --short HEAD`.

2. **Load the 1Password service account** (D199). Never print secret values.

   ```bash
   export OP_SERVICE_ACCOUNT_TOKEN="$(powershell.exe -NoProfile -Command "[Environment]::GetEnvironmentVariable('OP_SERVICE_ACCOUNT_TOKEN','User')" | tr -d '\r\n')"
   ```

   Write a scratch env file outside the repo that holds only a reference:

   ```
   SUPABASE_DB_PASSWORD=op://Projects/GymBro - Supabase/Supabase staging - db owner
   ```

3. **Dry run.**

   ```bash
   op run --env-file="$ENV_FILE" -- npx supabase db push --linked --dry-run
   ```

   The output must list only migrations that are on `main` and newer than the last one in `docs/INFRASTRUCTURE.md`. Stop if it lists anything else, reports drift, or asks to repair history. Show the list to the user.

4. **Push.** Run the same command with `--yes` in place of `--dry-run`. `op run` masks the password in the output. Then run `npx supabase migration list --linked` through `op run` the same way, and check that local and remote match.

5. **Deploy the API.** From the repo root, run `apps/api/node_modules/.bin/vercel deploy --prod --yes`. Note the deployment URL it prints.

6. **Smoke-test.**

   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' https://gymbro-api-staging.vercel.app/api/v1/auth/configuration   # 200
   curl -s -i https://gymbro-api-staging.vercel.app/api/v1/me | head -1                                          # 401
   ```

   `/me` must answer `401` with `application/problem+json` and code `UNAUTHENTICATED`.

7. **Record it.**
   - Update the staging row in `docs/INFRASTRUCTURE.md` with the last migration, the API commit and today's date.
   - Append a `docs/WORKLOG.md` handoff.
   - Ship both on a docs branch with a PR, because `main` is protected.
   - Delete the scratch env file.

Staging keeps `VERIFY_MODE=disabled` until the user approves a live WhatsApp send. This skill never changes Vercel environment variables, and it never sends a message.
