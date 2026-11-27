# Pantry Paper

Pantry Paper is a mobile-first grocery list PWA built with Next.js, Supabase, and Vercel. It supports:

- Google sign-in (only) through Supabase native Auth
- Unlimited personal and shared grocery lists
- Share-by-link collaboration for signed-in users
- Realtime multi-device sync with Supabase Realtime
- Archive-based product suggestions
- Optimistic updates with a local offline mutation queue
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

5. Run the SQL migrations in order from [supabase/migrations](/Users/zeevkatz/proj/meow/supabase/migrations), including [202606170000_native_auth_google.sql](/Users/zeevkatz/proj/meow/supabase/migrations/202606170000_native_auth_google.sql), which switches identity from the legacy `app_users` table to Supabase's native `auth.users`.

6. Start the app:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Supabase Notes

- The app uses cookie-based auth via `@supabase/ssr`.
- Shared list membership is handled by the `join_list_by_slug` RPC.
- Item writes go through RPC functions so optimistic updates, offline replay, and realtime reconciliation all share the same mutation contract.
- RLS allows members to read and edit only the lists they belong to.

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
npm run build
```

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
- Supabase helpers: [src/lib/supabase](/Users/zeevkatz/proj/meow/src/lib/supabase)
