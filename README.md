# Pantry Paper

Pantry Paper is a mobile-first grocery list PWA built with Next.js, Supabase, and Vercel. It supports:

- Google sign-in (only) through Supabase native Auth
- Unlimited personal and shared grocery lists
- Share-by-link collaboration for signed-in users
- Realtime multi-device sync (Supabase Realtime, with polling as a fallback)
- Archive-based product suggestions
- Instant, offline-safe changes: every edit is kept on the device and retried until the server has it
- English and Hebrew UI with LTR and RTL support

## Stack

- Next.js 16 App Router
- React 19
- Tailwind CSS v4
- Supabase Auth, Postgres, Realtime, and RLS
- TanStack Query with IndexedDB cache persistence
- Vercel for hosting

## Local Setup

1. Install dependencies:

```bash
npm install
```

2. Copy the env template:

```bash
cp .env.example .env.local
```

3. Fill in:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
- `NEXT_PUBLIC_SITE_URL`

4. Create a Supabase project and enable:

- Google auth provider (only — disable Email signups so Google is the sole provider)
- Realtime

5. Run the SQL migrations in order from [supabase/migrations](/Users/zeevkatz/proj/meow/supabase/migrations), including [202606170000_native_auth_google.sql](/Users/zeevkatz/proj/meow/supabase/migrations/202606170000_native_auth_google.sql), which switches identity from the legacy `app_users` table to Supabase's native `auth.users`, and [202612200000_restore_row_level_security.sql](supabase/migrations/202612200000_restore_row_level_security.sql), which turns row level security back on for the core tables.

6. Start the app:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Supabase Notes

- The app uses cookie-based auth via `@supabase/ssr`.
- Shared list membership is handled by the `join_list_by_slug` RPC.
- Item writes go through RPC functions so optimistic updates, offline replay, and realtime reconciliation all share the same mutation contract.
- RLS lets signed-in members read only the lists they belong to; there are no direct-write policies, so every write goes through the `*_with_session` security definer functions. (RLS was off on the core tables from `202605170030_custom_auth_api.sql` until `202612200000_restore_row_level_security.sql`.)

## How List Sync Works

Code: [src/lib/sync](src/lib/sync). The rules, each covered by `npm test`:

- **Every change goes into a per-list outbox** saved in `localStorage` before anything is sent. It survives reloads, app restarts and being offline, and is sent from whichever page the app opens on next.
- **One sender per list, in order.** Changes go out one at a time, in the order they were made, also across tabs (Web Locks). Every endpoint is idempotent, so resending after an unclear failure is safe.
- **The screen is always "server copy + my unsent changes".** Each snapshot from the server gets the outbox replayed on top by pure reducers ([reducers.ts](src/lib/sync/reducers.ts)) that mirror the SQL functions. A slow or stale response therefore cannot make an item jump back. A change is only forgotten once a read that *started after* the server acknowledged it has arrived.
- **Failures are classified, not guessed** ([http.ts](src/lib/http.ts), [api-errors.ts](src/lib/api-errors.ts)). No connection or timeout: retried forever, quickly once a read works again. 5xx: retried, dropped only after repeated failures while reads succeed. 401: kept, user asked to sign in again. Other 4xx: dropped, and the user is told which item.
- **Realtime is a doorbell.** A change by someone else triggers an immediate re-read; the events carry no data the app uses. If Realtime is unavailable, polling (2 s while shopping, 10 s otherwise) keeps the list fresh.
- **The header tells the truth:** "All changes saved", "Saving…", "Offline · N changes will sync automatically", "Weak connection, retrying…" or "Signed out. Sign in again to sync". Items with unsent changes show "Waiting to sync".

## Database Keep-Alive

`GET /api/keep-alive` is public and runs an uncached, read-only database query.
It returns `200` with `{ "ok": true }` when the query succeeds, or `503` with
`{ "ok": false }` when the database is unavailable or the query times out.
Point an external scheduler or uptime monitor at this endpoint a few times daily
to generate database activity even when the app is idle, following
[Supabase's activity guidance](https://supabase.com/docs/guides/platform/free-project-pausing).
The endpoint does not schedule itself.

## Quality Checks

```bash
npm run lint
npm test
npm run build
```

`npm test` runs the unit tests in [tests](tests) with Node's built-in test runner (Node 22.6 or newer, no extra dependencies).

The build script uses `webpack` mode because Turbopack panicked in the local sandbox during verification.

## Deploying To Vercel

1. Push the repository to GitHub.
2. Import the project into Vercel.
3. Add the same three environment variables from `.env.local`.
4. Make sure the Supabase auth redirect URLs include:

- `http://localhost:3000/auth/callback`
- `https://your-production-domain.com/auth/callback`

5. Deploy.

## Key Files

- App shell: [src/app/layout.tsx](/Users/zeevkatz/proj/meow/src/app/layout.tsx)
- Dashboard route: [src/app/page.tsx](/Users/zeevkatz/proj/meow/src/app/page.tsx)
- Shared list route: [src/app/lists/[shareSlug]/page.tsx](/Users/zeevkatz/proj/meow/src/app/lists/[shareSlug]/page.tsx)
- List client logic: [src/components/lists/list-client.tsx](/Users/zeevkatz/proj/meow/src/components/lists/list-client.tsx)
- List sync engine: [src/lib/sync](src/lib/sync)
- Supabase helpers: [src/lib/supabase](/Users/zeevkatz/proj/meow/src/lib/supabase)
