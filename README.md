# MTG Card Scout

Scout evaluates paper Magic cards for Commander decks. This first slice runs
against one candidate and one deck at a time. It saves the Evaluation to Postgres,
then displays it in the owner-only Draft Watchlist. Set discovery, triage,
Backfill, and Deck Sync are not part of this slice.

## Run Scout

Use Python 3.12+ and a Neon database. Put its connection string in the
`DATABASE_URL` environment variable and a Google AI Studio key in
`GEMINI_API_KEY`. `GEMINI_MODEL` is optional; it defaults to `gemini-3.5-flash-lite`.
Scout sends the rubric, seed cards and their roles, and candidate gameplay to
Gemini. Keep credentials and any private deck files out of git.

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -e '.[test,lint]'
python -m scripts.scout init-db
```

Use [the example deck](decks/example.json) as a template or try it as-is with
Scryfall's Card JSON for an eligible paper card not in the seed:

```sh
curl -fsS -H 'User-Agent: MTGCardScout/0.1' -H 'Accept: application/json' \
  'https://api.scryfall.com/cards/named?exact=Wall%20of%20Blossoms' -o card.json
python -m scripts.scout evaluate --deck decks/example.json --card card.json
```

Run the same command again to see `Evaluation reused.` with no duplicate
Gemini submission. Run only one Scout process at a time. Omitting the `seed`
from a deck marks its new Evaluation **Unverified**.

## Open the Draft Watchlist

Use Node.js 26 (pinned in `.node-version`). Configure a Google OAuth **Web application** with the
callback `http://localhost:5173/auth/callback` for development and
`https://<your-domain>/auth/callback` for deployment.

Set these server-only environment variables in `web/.env` locally or in Vercel:

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Connection string for the same database Scout writes to |
| `GOOGLE_CLIENT_ID` | OAuth web client ID |
| `GOOGLE_CLIENT_SECRET` | OAuth web client secret |
| `ALLOWED_EMAIL` | The one Google account allowed in |
| `SESSION_SECRET` | A random signing secret, e.g. generated with `openssl rand -hex 32` |

```sh
cd web
npm ci
npm run dev
```

Open `http://localhost:5173`, sign in, and check that the saved card, verdict,
score, and bear case remain after reloading. For deployment, use `web` as the
Vercel project root.

## Verify without live Google or Gemini credentials

`npm --prefix web install` turns on a pre-commit hook that runs the fast checks on the staged changes.
The database suites need a disposable UTF-8 Postgres; start a real one in a
separate terminal (it installs on first run and is deleted on Ctrl-C), then
export the `TEST_DATABASE_URL` it prints:

```sh
npm --prefix web run db:test-server
```

`REQUIRE_DB=1` makes the Python database tests fail instead of skipping when
`TEST_DATABASE_URL` is missing.

```sh
ruff check .
mypy
REQUIRE_DB=1 python -m pytest
npm --prefix web run lint
npm --prefix web test
npm --prefix web run test:db
npm --prefix web run check
npm --prefix web run build
```
