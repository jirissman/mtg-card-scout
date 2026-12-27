# Draft Watchlist

The private, server-rendered Watchlist is at `/`. It shows the latest saved
Evaluation for each deck/card pair. Scout writes the Evaluations; the web app
only reads them.

## Run locally

Use Node.js 26 (see `.node-version` at the repository root). In `web/`, run `npm ci`, copy `.env.example` to `.env`,
set the values below, and run `npm run dev`. For Google sign-in use
`http://localhost:5173` (use the exact host and port you registered).

| Server variable | Value |
| --- | --- |
| `DATABASE_URL` | Postgres TCP URL for a database initialized with `db/schema.sql` from the repository root. For Neon, use the pooled URL with `sslmode=verify-full`. The app only needs `SELECT` on `evaluations`. |
| `GOOGLE_CLIENT_ID` | Google OAuth **Web application** client ID. |
| `GOOGLE_CLIENT_SECRET` | Secret for that client. |
| `ALLOWED_EMAIL` | The single verified Google account email allowed in. Use a Gmail or managed Google Workspace address so Google is authoritative for the address. |
| `SESSION_SECRET` | Random secret of at least 32 characters, e.g. generated with `openssl rand -hex 32`. The app refuses to start with a shorter one. Changing it invalidates existing sessions. |

In the Google OAuth Web client, register `http://localhost:5173/auth/callback`
and the exact production `https://<app-host>/auth/callback` as authorized
redirect URIs. If the consent app is in Testing, add the owner as a test user.
No JavaScript origin is needed for the server-side flow.

## Vercel

Use `web/` as the Vercel root directory and the SvelteKit framework preset.
Set the five server variables above in the appropriate deployment environment
and deploy with the Node.js 26 runtime. A preview needs its own registered
callback URI if you want Google sign-in there.

## Checks

Run these from `web/`:

```sh
npm run lint
npm run check
npm test
TEST_DATABASE_URL='postgresql://…' npm run test:db
npm run build
```

`npm test` checks anonymous page, page-data, and API denial. `test:db` requires
a disposable Postgres database whose role can create schemas. It applies the
shared SQL schema in a unique, temporary schema and drops that schema afterward.
It exercises sign-in, rejected callbacks, and rendering persisted rows after
reload over HTTP. Only the Google network calls are stubbed; no Google
credentials are needed.
