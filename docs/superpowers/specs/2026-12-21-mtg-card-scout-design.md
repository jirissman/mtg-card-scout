# `mtg-card-scout` Design Document

**Date:** 2026-12-21
**Status:** Ready for user approval (builder check complete)
**Size:** Project (multi-part pipeline, database, and mobile-friendly web UI)

---

## 1. Intent & Why

Magic releases far too many cards to review by hand. The user last did a full-day pass across new cards in 2022 with 5 decks; they now run roughly 10 decks (many with unusual, commander-specific synergies that EDHREC popularity misses).

`mtg-card-scout` automates scouting across **every paper-legal first-printing card** without flooding the user with draft chaff, so they can:

1. **Before/during FNM draft (`spoiler` mode):** Pull up a wider, more speculative watchlist on their phone to see what cards to ask other drafters for—even when early Scryfall Oracle text is still provisional.
2. **After a set releases (`finalized` mode):** Review a tighter list of genuine upgrades worth ordering online, scored against the real decklist and flex slots.
3. **Between releases (`backfill` mode):** Slowly crawl backward through older paper-legal releases (starting with the newest unanalyzed chunk and working back toward 2022 and earlier) to catch cards missed since their last manual pass.

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- Evaluate **100% of paper-legal first-printing Magic cards** (main sets, Commander precons, Universes Beyond, Secret Lair, Jumpstart, bonus sheets, promos, etc.).
- Score every candidate card directly against each active deck's rules and current decklist—never gating on EDHREC popularity.
- Run **per-card (or tiny configurable batch)** Gemini evaluations with **bear-case-first reasoning** (`chaff_check` before score) for high-signal evaluations instead of dumping entire sets into one prompt.
- Catch both obvious staples (`Staple`) and weird synergy gems (`Sleeper`), with looser surfacing for FNM `spoiler` mode and tighter surfacing for `finalized` / online ordering.
- Persist evaluations, backfill progress, and **per-card, per-deck triage statuses** (`new`, `watch`, `maybe`, `ordered`, `dismissed`) in a lightweight hosted database synced across phone and desktop.
- Re-evaluate cards cleanly when `spoiler` text becomes `finalized` or Oracle text changes, without losing triage decisions or re-paying for already-evaluated unchanged cards.
- Leave a clean hook to trigger an on-demand set evaluation from the UI right before FNM (deferred from V1 UI, supported by the workflow design).

### Non-Goals
- Automatic live scraping of Moxfield (use committed/exported snapshots).
- Deckbuilding automation (e.g., auto-generating complete 100-card lists or mana bases).
- Price-tracking engine or cart checkout integration (basic Scryfall metadata/price display is optional, not a core system).
- Multi-user accounts, social features, or public sharing.
- GitHub Issue creation for card alerts (replaced by the web UI and DB).

### Anti-Goals (failures even if the code technically works)
- **Dropping sleepers via naive global Python filters:** Rejecting all vanilla creatures or high-mana-value cards globally would silently kill cards decks actually want (e.g., high-toughness walls in Arcades, madness cards in Anje).
- **Skipping finalized sets because of a spoiler pass:** A pre-release scan must never permanently mark a set as "done."
- **Drowning the user in noise:** Dumping an entire backfill backlog in one run, spamming reprints, or surfacing unvetted draft chaff on the `finalized` view.
- **Re-paying LLM tokens on crash/retry:** A mid-set timeout or API rate limit must resume from already-persisted card evaluations.
- **Whole-set LLM prompts:** Evaluating dozens or hundreds of cards in a single Gemini prompt degrades reasoning quality and skips cards in the middle.

## 3. Constraints

- Solo operator, zero-to-near-zero hosting budget (prefer generous free tiers).
- Mobile-first readability for checking FNM draft targets at an LGS, plus desktop usability for ordering singles.
- Polite Scryfall API usage (respect rate limits and required `User-Agent`/`Accept` headers).
- Gemini API usage via `GEMINI_API_KEY` secret and official current `google-genai` SDK; model configurable via `GEMINI_MODEL` env var.
- Default tuning assumes the **Gemini API free tier** (conservative pacing, `429` exponential backoff, resumable checkpoints, bounded `MAX_EVALS_PER_RUN`). Note: Gemini API billing/quotas (Google AI Studio / Cloud) are separate from Antigravity plan limits; switching to paid billing later requires only raising `MAX_EVALS_PER_RUN` and/or enabling context caching via env vars.
- **Public GitHub repository** (portfolio-friendly, unlimited GitHub Actions minutes). Decklists and rubrics are public; all API keys, DB tokens, and UI passcode secrets live strictly in GitHub Actions / web-host environment variables.
- Single-user protection on the web app: no anonymous writes to the triage DB and no unauthenticated trigger endpoint that could burn Gemini credits.
- Draft design notes noted early Scryfall Oracle lag (especially DFCs/split cards); provisional evaluations must be clearly marked as such in data and UI.

## 4. Approaches Considered

| Approach | Summary | Trade-offs | Outcome |
|---|---|---|---|
| **1. GitHub Actions (Python) + Hosted Lightweight DB + Thin Web UI** | Scheduled/manual Python pipeline runs on GitHub Actions, writes results & backfill cursor to a hosted DB; mobile-friendly web UI reads and writes triage state via small authenticated API routes. Future "run set now" calls `workflow_dispatch`. | Free-tier friendly; no serverless timeouts during long per-card Gemini loops; keeps Python pipeline cleanly separated from UI. Slight wiring across GitHub Actions + web host/DB. | **Picked by user** |
| **2. All-in-one Serverless Web App (Cloudflare Workers + D1, or Firebase)** | Single TypeScript app serves UI, DB, cron, and on-demand eval endpoint with no GitHub Actions glue. | Simplest deploy and most direct UI-to-run path, but moves pipeline out of Python and requires chunking/queuing around tight serverless execution limits. | Rejected |
| **3. Single Python Service + SQLite on Volume (Fly.io / Railway)** | FastAPI serves UI, SQLite file on persistent disk, internal scheduler, background set runs. | Simplest mental model and zero timeouts, but carries a small monthly container/volume cost (~$3–5/mo). | Rejected |

**Why Option 1 won:** Per-card/tiny-batch Gemini evaluation across 100% of paper-legal cards means long-running, rate-limited loops with retries. GitHub Actions handles those cleanly at $0, pairs naturally with Python, and lets the web UI stay fast and tiny while keeping a straightforward `workflow_dispatch` path for an on-demand FNM button later.

## 5. Architecture & Decisions

### 5.1 System Overview

```text
GitHub Actions (daily/weekly cron + manual dispatch: set_code / mode / max_calls)
  → Python pipeline (scripts/scout.py)
      1. Scryfall ingestion (sets + paper-legal first printings, polite throttling)
      2. Queue selector (active spoilers → pending finalized → next backfill month)
      3. Deterministic per-deck pre-filter (format legality, color identity, decklist diff, deck-specific hard rejects)
      4. Per-card / tiny-batch Gemini structured JSON eval (bear case first: chaff_check → bucket + score)
      5. Immediate checkpoint upsert into hosted DB (resumable on error/rate limit)
      6. Optional Markdown snapshot report written as workflow artifact or repo summary
  ↕
Hosted Lightweight DB (cards, deck_evals, card_triage, runs, backfill_chunks)
  ↕
Small Web UI (mobile-friendly SPA + thin server API routes with single-user passcode auth)
  - FNM Draft / Spoilers view (filter by set, wider threshold)
  - Upgrades / Online Order view (tighter threshold, deck/bucket/score filters)
  - Backfill / History view
  - Per-card, per-deck triage actions: new | watch | maybe | ordered | dismissed
  - (V2 hook) "Evaluate set now" button → POST /api/trigger-run → GitHub workflow_dispatch
```

### 5.2 Stack Choices (My Calls — Adjustable)
- **Database:** **Turso (libSQL / SQLite)** — free tier, no inactivity auto-pause, SQLite simplicity, official Python and JS clients. (All browser access goes through server API routes so DB write tokens never reach the client.)
- **Web UI + API Routes:** **TypeScript web app (e.g., Next.js or SvelteKit/React + Pages Functions) deployed on Cloudflare Pages or Vercel** — free tier, mobile-first layout, simple single-user passcode session cookie protecting mutations and future trigger routes.
- **Pipeline:** **Python 3.12** using `google-genai` (Structured Outputs), `httpx` (Scryfall client with caching & rate-limit delay), and Turso HTTP/SDK client.
- **Deck config & snapshots:** Stored in git under `decks/` and `snapshots/` (version-controlled public rubrics and Moxfield exports). Track **`rubric_hash`** (from `<deck>.md` + `manifest.json` rules) and **`snapshot_hash`** (from the Moxfield export) **separately** so a routine 1-card decklist swap is distinguishable from a strategy rewrite.
- **Forward-only rubric/snapshot updates (my call):** Updating a deck's rubric or Moxfield snapshot applies **forward-only** by default (never auto-re-running years of historical backlog). A manual `force_reeval` workflow/CLI flag handles intentional full re-evaluations after a major strategy change.

### 5.3 Scryfall Scope, Windowing, and Backfill Logic (My Call)
- **Card universe:** Paper-legal first printings only—query equivalent of `game:paper is:firstprinting -is:digital -is:funny -t:token -layout:art_series -layout:emblem` (excluding strictly non-playable memorabilia/art/token objects). Preserve all faces for DFCs/split/adventure cards in the normalized card record.
- **Oracle fingerprint (`oracle_hash`):** Deterministic hash of canonical gameplay fields (face names, mana cost, type line, oracle text, power, toughness, loyalty, defense, keywords, color identity, legalities). Used to detect finalized text updates after provisional spoiler runs.
- **Backfill unit:** **Calendar month buckets (`YYYY-MM`)** of `released_at` dates, **plus** each card's `set_code` and `set_name` stored on the card row.
  - Why calendar months: Catches Secret Lairs, Jumpstart, promos, Commander precons, and main sets with zero gaps between set release boundaries, while `set_code` still lets the UI show a clean single-set FNM draft watchlist.
  - Direction: Start from the **most recently released unanalyzed month** and step backward month-by-month (no hard stop needed, default display target down to `2022-01` or configurable `BACKFILL_FLOOR`).
- **Scheduled run priority (one bounded run, deck-by-deck):**
  1. **Active spoiler / pre-release sets:** Draftable/upcoming sets whose release is within a spoiler window or currently flagged via Scryfall `set_type` + `released_at`. Evaluated in `spoiler` mode.
  2. **Finalized catch-up:** Any recently released set/month (since last run, or previously evaluated only in `spoiler` mode whose `released_at` has passed, or whose card `oracle_hash` changed). Evaluated in `finalized` mode.
  3. **Backfill trickle:** If steps 1–2 have no pending work (or budget remains), pull the newest incomplete `(YYYY-MM, deck_id)` pair and process cards up to the run's configurable Gemini call cap (`MAX_EVALS_PER_RUN`).
- **Deck-by-deck execution order (my call):** Within a target set or backfill month, finish one active deck before switching to the next. That keeps prompt/context prefixes hot for caching and delivers complete, usable decks sooner instead of leaving every deck half-finished.
- **Manual dispatch overrides:** Accept optional `set_code` (e.g., right before FNM), `mode` (`spoiler` | `finalized`), `month` (`YYYY-MM`), `decks` (subset filter), `force_reeval` (bool), and `max_evals`. Manual runs still record completed card evals in the DB so work isn't wasted, and don't break the backfill cursor.

### 5.4 Deck Config & Deterministic Pre-Filter
- **`decks/manifest.json`:** Per-deck metadata:
  - `id`, `name`, `active` (bool), `tier` (`v1` | `v2`), `format` (e.g., `commander`; keeps legality/banlist/singleton rules format-agnostic)
  - `commander` / `color_identity` (array of W/U/B/R/G when format uses it)
  - `bracket` (optional, Commander bracket limit)
  - `snapshot_path` (Moxfield export file; missing/dirty list marks deck `unverified`)
  - `rubric_path` (`decks/<deck>.md`)
  - `hard_rejects` (explicit opt-in structured rules only—e.g., `max_mv` with `bypass_on_keywords`/`bypass_on_oracle_regex`, disallowed land patterns)
- **`decks/<deck>.md`:** Concise, testable rubric (constraints and triggers, not prose):
  - **Game plan:** Win condition, target speed, typical mana available.
  - **Hard rejects:** Curve caps, land rules (e.g., no tapped/Pathway/Tangoland fillers in Arcades), bracket limits.
  - **Sleeper triggers:** Niche interactions that bypass generic mana-value penalties (e.g., 1-mana protection for Killian, fight/bite for Shelob, earthbending/landfall for Toph).
  - **Flex slots:** Cards currently under review so upgrades have a clear bar to beat.
  - **Pivot note (optional):** e.g., Toph → *Toph, Hardheaded Teacher*; Minn → illusion-tribal pivot.
- **Deterministic pre-filter rules (Python, before Gemini):**
  1. Card must be legal in the deck's `format` (skip banned / not-legal cards; note: in `spoiler` mode for unreleased sets, allow `not_legal` *only* when set hasn't released yet so Scryfall legalities lag doesn't drop brand-new Commander-legal spoilers).
  2. Color identity subset check (for Commander decks).
  3. Exact card-name diff against current Moxfield snapshot (skip cards already in deck; skip diff only if deck is marked `unverified`, flagging evals accordingly).
  4. Only **per-deck explicit** `hard_rejects` from `manifest.json`—**no global vanilla/curve killer.**
  - Cards rejected by the pre-filter don't call Gemini (optionally store lightweight count/reason stats per run for debugging false rejections).

### 5.5 Per-Card Gemini Evaluation & Rubric Calibration
- **Chunking:** Default `EVAL_BATCH_SIZE = 1` (single card per Gemini call) for highest quality; configurable up to a small integer (e.g., `3`) if needed later for throughput/quota.
- **Context sent per call:** Deck rubric (`<deck>.md`), concise current decklist summary (cards + flex slots), evaluation mode (`spoiler` vs `finalized`), and full normalized card JSON (all faces, mana cost, typeline, oracle text, stats, set, legality/provisional status).
  - Use Gemini context caching (when supported/worthwhile for repeated calls on the same deck) or keep the prompt prefix identical per deck so repeated single-card calls stay fast and cheap.
- **Structured JSON output (per card):**
  - `chaff_check` (string, **generated first**): Explicit bear case—why this card might be cut compared to the deck's curve, existing cards, or flex slots.
  - `bucket`: `"Staple"` | `"Sleeper"` | `"Skip"`
  - `pivot` (bool): Whether the card specifically serves the deck's planned pivot.
  - `score` (integer `1`–`10`): Calibrated to mode (`spoiler` allows speculative upside; `finalized` demands a real upgrade or clear unique slot).
  - `replaces` (optional string): Existing card / flex slot it would compete with.
  - `summary` (1–2 concise sentences): Why it fits (or why it's a sleeper).
  - `provisional` (bool): True when evaluated in `spoiler` mode or missing finalized Scryfall Oracle text.
- **Default visibility thresholds in UI (my call, adjustable via filter):**
  - **FNM Draft / Spoiler view:** Show `score >= 5` (or any `Sleeper` / `pivot` tagged `>= 4`) so "out-there picks to ask people for" surface reliably.
  - **Full Set / Online Order view:** Show `score >= 7` (default), filterable down to `1` and up to `10`.
- **Idempotency & retry:**
  - Key current evaluations on `(deck_id, oracle_id, mode, oracle_hash)` (storing `rubric_hash` and `snapshot_hash` as separate metadata columns). Skip an eval only when `(deck_id, oracle_id, mode, oracle_hash)` already exists—unless `force_reeval` is set.
  - Because `oracle_hash` is part of the uniqueness check, any real Oracle text change (such as provisional `spoiler` text finalized differently) automatically triggers a re-evaluation—even if the user previously dismissed the earlier text version.
  - Write immediately after each card evaluation succeeds so partial runs always save progress.
  - Exponential backoff on HTTP `429` / transient Gemini/Scryfall errors; clean exit with saved progress if daily quota is exhausted.

### 5.6 Triage State & UI Behavior
- **Per-card, per-deck triage statuses (`card_triage`):**
  - `new` (default; implicit if no row exists)
  - `watch` (ask for at FNM draft / keep an eye on)
  - `maybe` (considering for deck)
  - `ordered` (bought / acquired / in transit)
  - `dismissed` (hidden for good from default views)
- **Triage rule on text updates:** `dismissed`, `maybe`, `ordered`, and `watch` persist as long as the card's `oracle_hash` is unchanged (including a `spoiler` → `finalized` pass where Oracle text didn't change). **If `oracle_hash` actually changes** after triage, re-evaluate the card, attach a `"Text updated"` badge, and **resurface it** for re-check (preserving the prior triage status for reference rather than silently keeping it buried).
- **Core UI screens (mobile-first):**
  1. **FNM Draft / Spoilers:** Filter by set code (defaulting to newest/active spoiler set) and deck(s). Shows card image (Scryfall URL), bucket badge, score, provisional flag, bear-case summary (`chaff_check`), and one-tap status buttons (`Watch`, `Maybe`, `Dismiss`).
  2. **Upgrades / Full Set:** Higher default score filter (`≥ 7`), filter by deck, release month/set, bucket (`Staple`/`Sleeper`), `pivot`, and status (hiding `dismissed` by default). Shows `replaces` candidate and price hint if present.
  3. **Backfill & Runs:** Shows which `YYYY-MM` months and sets are complete, in progress, or pending, plus last run stats (cards fetched, pre-filtered, evaluated, errors).
  4. **Card detail drawer/modal:** Full Oracle text (all faces), `chaff_check`, `replaces`, Scryfall link, deck rubric tags, and triage controls across all decks that flagged that card.
- **Auth:** Single passcode/password login stored as a hashed env var, issuing an `HttpOnly` secure session cookie. Reads can also require login (private personal tool, prevents bots/crawlers from scraping).

### 5.7 Initial Deck Roster (All Commander)
All 10 active/planned decks are **Commander** (`format` stays configurable in `manifest.json` so non-Commander formats remain possible later):
- **V1 (Moxfield lists + initial deck ethos ready):** Arcades, Killian, Shelob, Toph *(tracking pivot to Toph, Hardheaded Teacher)*. Exact commander card names (and any Partner/pivot color-identity rules) are entered when seeding `decks/manifest.json`.
- **V2 (remaining active decks):** Valgavoth, Anje, Sythis, Minn *(illusion-tribal pivot)*, Neheb *(trim list first)*, Jace *(needs Moxfield list)*.

### 5.8 Repository Layout
```text
mtg-card-scout/
├── .github/workflows/scout.yml      # Scheduled + manual workflow_dispatch
├── decks/
│   ├── manifest.json                # Deck metadata, format, color identity, opt-in hard_rejects
│   └── <deck>.md                    # Concise testable deck rubrics
├── snapshots/                       # Periodic Moxfield exports (text/CSV)
├── scripts/
│   ├── scout.py                     # CLI entry point (scheduled / manual / backfill)
│   ├── scryfall.py                  # Scryfall query, pagination, normalization, oracle_hash
│   ├── filters.py                   # Deterministic per-deck pre-filter + Moxfield diff
│   ├── evaluator.py                 # Per-card Gemini structured JSON eval + retries
│   └── db.py                        # Turso schema, upserts, queue/cursor queries
├── web/                             # Mobile-friendly web UI + thin API routes
├── tests/                           # Unit tests (filters, diff, hashing, queue priority, schema)
└── docs/superpowers/specs/
```

### 5.9 Secrets & Environment Variables
- **GitHub Actions:** `GEMINI_API_KEY`, `GEMINI_MODEL`, `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, optional `SCRYFALL_USER_AGENT`, `MAX_EVALS_PER_RUN`, `EVAL_BATCH_SIZE`, `BACKFILL_FLOOR`.
- **Web Host:** `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `APP_PASSWORD_HASH`, `SESSION_SECRET`, and (when V2 trigger button lands) `GITHUB_DISPATCH_TOKEN` (fine-grained PAT scoped only to `actions:write` on this repo).

## 6. Left to the Builder

- Exact Turso SQL DDL, indexes, and migration script (preserving uniqueness on card eval keys and sticky triage rows).
- Exact web framework choice between Next.js (Vercel) and SvelteKit/Astro/React (Cloudflare Pages) as long as it supports server-side API routes, mobile-first styling, and simple cookie auth.
- Exact Scryfall `set` detection heuristic for active spoiler windows (e.g., `released_at` within `[-60d, +7d]` + `set_type` filters), verified against live Scryfall responses during implementation.
- Exact Moxfield export parsing (handling basic Moxfield text export, sideboards/commanders/maybeboards, and DFC names like `Front // Back`).
- Context caching vs plain repeated prefix for per-card Gemini calls (benchmark token cost/latency with `google-genai`).
- Exact schedule cadence (daily vs weekly cron) and default `MAX_EVALS_PER_RUN` tuned to the user's Gemini API tier/quota.
- Exact visual design system for the mobile UI (dark/light theme, card grid vs compact list density).

## 7. Calls Made by Me (Quick Check Before Approval)

- **Gemini API free-tier defaults:** Antigravity plan limits are separate from `GEMINI_API_KEY` API billing, so the design defaults conservatively for free-tier Gemini API quotas (resumable checkpoints, `429` backoff, bounded `MAX_EVALS_PER_RUN`). Let me know if you already use paid Gemini API billing and want higher defaults/caching turned on from day one.
- **Stack:** Turso (libSQL/SQLite) + Python 3.12 (`google-genai`, `httpx`) on GitHub Actions + small TypeScript web app on Cloudflare Pages or Vercel behind single-user passcode auth.
- **Backfill bucket:** Calendar-month (`YYYY-MM`) release windows of `game:paper is:firstprinting` cards, newest unanalyzed first working backward, paired with per-card `set_code` for FNM draft views.
- **Processing order:** Deck-by-deck within each set/month (better prompt caching and finishes complete decks sooner).
- **Rubric/snapshot changes:** Separate `rubric_hash` and `snapshot_hash`, forward-only by default, with a manual `force_reeval` override.
- **Default UI thresholds:** FNM Draft / Spoiler view defaults to `score >= 5` (or `Sleeper`/`pivot` `>= 4`); Online Upgrades / Full Set defaults to `score >= 7`.
