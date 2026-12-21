# `mtg-card-scout` Design Document

**Date:** 2026-12-21
**Status:** Ready for user approval (updated from review feedback)
**Size:** Project (multi-part pipeline, database, and mobile-friendly web UI)

---

## 1. Intent & Why

Magic releases far too many cards to review by hand. The user runs roughly 10 Commander decks (many with unusual, commander-specific synergies that EDHREC popularity misses), making manual set-by-set reviews unsustainable.

`mtg-card-scout` automates scouting across **every paper-legal first-printing card** without flooding the user with draft chaff, so they can:

1. **Before/during FNM draft (Spoiler / FNM view):** Pull up a wider, more speculative watchlist on their phone to see what cards to ask other drafters for—even when early Scryfall Oracle text is still provisional.
2. **After a set releases (Upgrades / Online Order view):** Review a tighter list of genuine upgrades worth ordering online, scored against the real decklist, card roles, and flex slots.
3. **Between releases (Backfill):** Steadily crawl backward through older paper-legal releases in fixed-size batches (newest unanalyzed cards first) to catch cards missed previously without spiky release-month loads.

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- Evaluate **100% of paper-legal first-printing Magic cards** (main sets, Commander precons, Universes Beyond, Secret Lair, Jumpstart, bonus sheets, promos, etc.).
- Score every candidate card directly against each active deck's rules, current decklist, and **per-card roles/slots**—never gating on EDHREC popularity.
- Run **per-card (or tiny configurable batch)** LLM evaluations with **bear-case-first reasoning** (`chaff_check` before score) for high-signal evaluations instead of dumping entire sets into one prompt.
- Produce **one stable, mode-independent evaluation per card** (and `oracle_hash`); let Python and the web UI apply looser surfacing thresholds for FNM/spoilers and tighter thresholds for online ordering.
- Catch both obvious staples (`Staple`) and weird synergy gems (`Sleeper`).
- Persist evaluations, backfill progress, deck roles/snapshots, and **per-card, per-deck triage statuses** (starting simple: `new`, `watch`, `ordered`, `dismissed`, easy to evolve as the product gets used) in a lightweight hosted Postgres database synced across phone and desktop.
- Re-evaluate cards cleanly only when Oracle text (`oracle_hash`) actually changes (e.g., provisional spoiler text finalized differently), without losing triage decisions or paying twice for unchanged cards.
- Provide an easy **paste/upload Moxfield export + diff** workflow (in the web UI and CLI) so keeping decklists in sync with Moxfield doesn't require building a Moxfield clone or relying on fragile scraping.
- Leave a clean hook to trigger an on-demand set evaluation from the UI right before FNM (deferred from V1 UI, supported by the workflow design).

### Non-Goals
- Automatic live scraping of Moxfield (no official public API; blocked by Cloudflare—use the paste/upload export flow instead).
- Deckbuilding automation (e.g., auto-generating complete 100-card lists or mana bases).
- Price-tracking engine or cart checkout integration (basic Scryfall metadata/price display is optional, not a core system).
- Multi-user accounts, social features, or public sharing.
- GitHub Issue creation for card alerts (replaced by the web UI and DB).

### Anti-Goals (failures even if the code technically works)
- **Dropping sleepers via naive global Python filters:** Rejecting all vanilla creatures or high-mana-value cards globally would silently kill cards decks actually want (e.g., high-toughness walls in Arcades, madness cards in Anje).
- **Skipping finalized cards because of a spoiler pass:** A provisional pre-release evaluation must be flagged as provisional and re-evaluated if its `oracle_hash` changes on release.
- **Drowning the user in noise:** Dumping an entire backfill backlog in one run, spamming reprints, or surfacing unvetted draft chaff on the upgrades view.
- **Re-paying LLM tokens on crash/retry or spoiler → release:** A mid-run timeout, rate limit, or spoiler card releasing with unchanged text must never trigger redundant LLM calls.
- **Whole-set LLM prompts:** Evaluating dozens or hundreds of cards in a single prompt degrades reasoning quality and skips cards in the middle.
- **Hard vendor lock-in on the LLM:** Swapping LLM providers later must not require rewriting the pipeline, database schema, or UI.

## 3. Constraints

- Solo operator, zero-to-near-zero hosting budget (prefer generous free tiers).
- Mobile-first readability for checking FNM draft targets at an LGS, plus desktop usability for ordering singles and pasting Moxfield deck updates.
- Polite Scryfall API usage (respect rate limits and required `User-Agent`/`Accept` headers).
- **LLM access:** Default to Gemini via the official current `google-genai` SDK using a free-tier Google AI Studio `GEMINI_API_KEY` (the user does not currently have a key, so initial setup includes creating a free key—no credit card required for free tier, and free-tier data usage is acceptable because decklists and cards are public). Keep the evaluator behind a thin provider interface so switching to another provider (e.g., OpenAI-compatible APIs like OpenRouter, GitHub Models, or local models) stays trivial.
- **Public GitHub repository** (portfolio-friendly, unlimited GitHub Actions minutes). Decklists and rubrics are public; all API keys, DB URLs, OAuth credentials, and session secrets live strictly in GitHub Actions / Vercel environment variables.
- Single-user protection on the web app via **Google OAuth** restricted to an explicit owner email allowlist (`ALLOWED_EMAIL`): no anonymous reads/writes and no unauthenticated trigger endpoints.
- Draft design notes flagged early Scryfall Oracle lag (especially DFCs/split cards); provisional evaluations must be clearly marked as such in data and UI.

## 4. Approaches Considered

| Approach | Summary | Trade-offs | Outcome |
|---|---|---|---|
| **1. GitHub Actions (Python) + Neon Postgres + SvelteKit on Vercel** | Scheduled/manual Python pipeline runs on GitHub Actions, writes results & progress to Neon Postgres; SvelteKit web UI reads/writes triage state and deck imports via server routes behind Google OAuth. Future "run set now" calls `workflow_dispatch`. | Free-tier friendly; no serverless timeouts during rate-limited per-card LLM loops; clean separation of Python pipeline and SvelteKit UI. Slight wiring across GitHub Actions + Vercel/Neon. | **Picked by user** |
| **2. All-in-one Serverless Web App (Cloudflare Workers + D1, or Firebase)** | Single TypeScript app serves UI, DB, cron, and on-demand eval endpoint with no GitHub Actions glue. | Simplest deploy and most direct UI-to-run path, but moves pipeline out of Python and requires chunking/queuing around tight serverless execution limits. | Rejected |
| **3. Single Python Service + SQLite on Volume (Fly.io / Railway)** | FastAPI serves UI, SQLite file on persistent disk, internal scheduler, background set runs. | Simplest mental model and zero timeouts, but carries a small monthly container/volume cost (~$3–5/mo). | Rejected |

**Why Option 1 won:** Per-card/tiny-batch LLM evaluation across 100% of paper-legal cards means long-running, rate-limited loops with retries. GitHub Actions handles those cleanly at $0, pairs naturally with Python, and lets the SvelteKit app on Vercel stay fast and minimal while keeping a straightforward `workflow_dispatch` path for an on-demand FNM button later.

## 5. Architecture & Decisions

### 5.1 System Overview

```text
GitHub Actions (daily/weekly cron + manual dispatch: set_code / decks / max_evals / force_reeval)
  → Python pipeline (scripts/scout.py)
      1. Scryfall ingestion (sets + paper-legal first printings, polite throttling)
      2. Queue selector (active spoiler sets → text-updated cards → newest unanalyzed backfill cards, capped at fixed MAX_EVALS_PER_RUN)
      3. Deterministic per-deck pre-filter (format legality, color identity, decklist diff, deck-specific hard rejects)
      4. Per-card / tiny-batch LLM structured JSON eval via provider adapter (default: Gemini; bear case first: chaff_check → bucket + score + slot)
      5. Immediate checkpoint upsert into Neon Postgres (resumable on error/rate limit)
      6. Optional Markdown snapshot report written as workflow artifact or repo summary
  ↕
Neon Serverless Postgres (cards, deck_evals, card_triage, deck_cards/roles, runs)
  ↕
SvelteKit Web App on Vercel (mobile-first UI + server API routes, Google OAuth + ALLOWED_EMAIL allowlist)
  - FNM Draft / Spoilers view (filter by set, looser Python/UI threshold)
  - Upgrades / Online Order view (tighter threshold, deck/bucket/score/role filters)
  - Backfill & Progress view (progress % by YYYY-MM / set_code + last run stats)
  - Deck Sync / Import page (paste or upload Moxfield text/CSV export → preview +added / -cut diff → save + optional GitHub commit)
  - Per-card, per-deck triage actions: new | watch | ordered | dismissed (extensible)
  - (V2 hook) "Evaluate set now" button → POST /api/trigger-run → GitHub workflow_dispatch
```

### 5.2 Stack Choices
- **Database:** **Neon (serverless Postgres)** — scale-to-zero free tier (1 GB storage, plenty for card metadata + evals across all decks), instant branching, standard `psycopg` in Python, `@neondatabase/serverless` (or Drizzle/`pg`) in SvelteKit, native Vercel Marketplace integration. (All browser access goes through SvelteKit server routes/loads so `DATABASE_URL` never reaches the client.)
- **Web UI + API Routes:** **SvelteKit (TypeScript)** deployed on **Vercel** (`@sveltejs/adapter-vercel`) — mobile-first layout, server-side API routes and form actions.
- **Auth:** **Google OAuth** restricted to an explicit single-user allowlist (`ALLOWED_EMAIL`), issuing an `HttpOnly`, `Secure` signed session cookie protecting all reads, writes, deck imports, and future trigger endpoints.
- **Pipeline:** **Python 3.12** using a thin LLM provider interface (`google-genai` default adapter), `httpx` (Scryfall client with caching & rate-limit delay), and `psycopg` (Neon Postgres).
- **Deck config & snapshots:** Stored in git under `decks/` and `snapshots/` (version-controlled public rubrics and Moxfield exports), synced cleanly from the UI or CLI import tool. Track **`rubric_hash`** (from `<deck>.md` + `manifest.json` rules) and **`snapshot_hash`** (from the current decklist) **separately** so a routine 1-card decklist swap is distinguishable from a strategy rewrite.
- **Forward-only rubric/snapshot updates (my call):** Updating a deck's rubric or decklist applies **forward-only** by default (never auto-re-running the entire historical backlog). A manual `force_reeval` workflow/CLI flag handles intentional full re-evaluations after a major strategy change.

### 5.3 Scryfall Scope, Queueing, and Backfill Logic
- **Card universe:**
  - **Released / backfill queries (clean, format-parameterized):**
    `game:paper is:firstprinting legal:commander` (using `legal:{format}` from each deck's manifest when adding non-Commander formats later). Scryfall's `legal:<format>` automatically excludes tokens, art series, emblems, digital-only cards, acorn/funny cards, and banned cards.
  - **Unreleased spoiler sets:** Scryfall marks unreleased cards as `not_legal` until official release day, so `legal:commander` alone hides spoilers. For active upcoming sets detected via Scryfall `/sets` (`set_type` + `released_at`), query `set:<code> is:firstprinting game:paper` (excluding non-playable extras like `-is:funny -is:digital -t:token -layout:art_series -layout:emblem` only for unreleased sets) and allow `not_legal` provisionally in the Python pre-filter until release day.
  - Preserve all faces for DFCs/split/adventure cards in the normalized card record.
- **Oracle fingerprint (`oracle_hash`):** Deterministic hash of canonical gameplay fields (face names, mana cost, type line, oracle text, power, toughness, loyalty, defense, keywords, color identity, legalities). Used to detect real text updates after provisional spoiler runs.
- **Fixed-size evaluation queue (even load):**
  - Instead of processing one whole calendar month per run (which creates huge spikes on main-set + precon months and tiny off-months), every scheduled run processes a **fixed cap of `MAX_EVALS_PER_RUN` unanalyzed `(card, deck)` pairs**.
  - Each card row stores `released_at`, derived `release_month` (`YYYY-MM`), `set_code`, and `set_name` strictly as **UI browsing and progress metadata** (e.g., FNM draft view by `set_code`, backfill `% complete` by month/set)—never as an all-or-nothing execution batch.
- **Scheduled run priority (one bounded run, deck-by-deck within each tier):**
  1. **Active spoiler / pre-release sets:** Upcoming draftable/Commander-relevant sets within the spoiler window (`provisional = true` derived in Python from `released_at > today` or Scryfall legality lag).
  2. **Updated / finalized catch-up:** Any card whose `oracle_hash` changed since it was last evaluated (including provisional spoiler cards whose final release text differed). Cards whose text stayed identical on release **do not** get re-evaluated—Python simply clears `provisional` once `released_at <= today` and legality matches.
  3. **Backfill queue:** While budget remains, pull the newest unanalyzed `(card, deck)` pairs ordered by `released_at DESC, oracle_id`, respecting an optional `BACKFILL_FLOOR` env var (unset = open-ended backward crawl).
- **Deck-by-deck execution order (my call):** Within the current priority tier/slice, finish one active deck before switching to the next. That keeps prompt/context prefixes hot for caching and delivers complete, usable deck views sooner instead of leaving every deck half-finished.
- **Manual dispatch overrides:** Accept optional `set_code` (e.g., right before FNM), `month` (`YYYY-MM`), `decks` (subset filter), `force_reeval` (bool), and `max_evals`. Manual runs persist completed evals into Neon so work isn't wasted and naturally advance progress.

### 5.4 Deck Config, Roles, Moxfield Import & Deterministic Pre-Filter
- **`decks/manifest.json`:** Per-deck metadata (no rollout `tier` field—deck rollout order is just a planning note):
  - `id`, `name`, `active` (bool), `format` (e.g., `commander`; keeps legality/banlist/singleton rules format-agnostic)
  - `commander` / `color_identity` (array of W/U/B/R/G when format uses it)
  - `bracket` (optional, Commander bracket limit)
  - `snapshot_path` (current Moxfield export file; missing/empty list marks deck `unverified`)
  - `rubric_path` (`decks/<deck>.md`)
  - `hard_rejects` (explicit opt-in structured rules only—e.g., `max_mv` with `bypass_on_keywords`/`bypass_on_oracle_regex`, disallowed land patterns)
- **Per-card deck roles (`deck_cards`):**
  - Store each card currently in a deck alongside optional **role/slot tags** (e.g., `Ramp`, `Removal`, `Card Draw`, `Protection`, `Finisher`, `Synergy Piece`, `Flex`) and an optional short note.
  - When importing a Moxfield export, parse tags automatically if present (to be verified against a real Moxfield CSV/text export during implementation). Where tags aren't exported or aren't maintained in Moxfield, allow simple optional editing in the web UI or a sidecar file (`decks/<deck>.roles.json`) so the evaluator always knows what slot each card fills.
- **Moxfield Update Workflow (Paste/Upload + Diff):**
  - Both an authenticated **Deck Sync** page in the SvelteKit app and a matching CLI helper (`scripts/import_deck.py`):
    1. Paste Moxfield text export or upload CSV export (handles commanders, mainboard, sideboards/maybeboards, DFC `Front // Back`).
    2. Preview exact diff (`+Added`, `-Cut`, `~Role/Tag changes`) before confirming.
    3. Save updated decklist + roles to Neon (immediately live for the pipeline & UI) and optionally commit the updated file to `snapshots/` via the GitHub API (`GITHUB_SNAPSHOT_TOKEN`) so git stays in sync.
- **`decks/<deck>.md`:** Concise, testable rubric (constraints and triggers, not prose):
  - **Game plan:** Win condition, target speed, typical mana available.
  - **Hard rejects:** Curve caps, land rules (e.g., no tapped/Pathway/Tangoland fillers in Arcades), bracket limits.
  - **Sleeper triggers:** Niche interactions that bypass generic mana-value penalties (e.g., 1-mana protection for Killian, fight/bite for Shelob, earthbending/landfall for Toph).
  - **Flex slots & role expectations:** Cards/slots currently under review so upgrades have a clear bar to beat.
  - **Pivot note (optional):** e.g., Toph → *Toph, Hardheaded Teacher*; Minn → illusion-tribal pivot.
- **Deterministic pre-filter rules (Python, before LLM):**
  1. Card must be legal in the deck's `format` (allow `not_legal` *only* when the card's set is unreleased so Scryfall legality lag doesn't drop brand-new spoilers).
  2. Color identity subset check (for Commander decks).
  3. Exact card-name diff against the latest deck snapshot (skip cards already in deck; skip diff only if deck is marked `unverified`, flagging evals accordingly).
  4. Only **per-deck explicit** `hard_rejects` from `manifest.json`—**no global vanilla/curve killer.**
  - Cards rejected by the pre-filter don't call the LLM (optionally store lightweight count/reason stats per run for debugging false rejections).

### 5.5 Per-Card Evaluation (Provider-Agnostic, Mode-Independent)
- **Provider abstraction:** `scripts/evaluator.py` defines a minimal `evaluate_cards(deck_context, cards) -> list[CardEval]` interface.
  - **Default adapter:** Gemini via `google-genai` (Structured Outputs), configurable model via `LLM_MODEL` (fallback `GEMINI_MODEL`).
  - Keeping the prompt, JSON schema, retries, and DB persistence outside the adapter makes swapping in an OpenAI-compatible provider (OpenRouter, GitHub Models, Ollama, etc.) a small self-contained adapter later.
- **Chunking:** Default `EVAL_BATCH_SIZE = 1` (single card per LLM call) for highest quality; configurable up to a small integer (e.g., `3`) if needed later for throughput/quota.
- **Context sent per call (no `spoiler`/`finalized` mode):** Deck rubric (`<deck>.md`), concise current decklist **grouped by card role/slot** (plus flex slots), and full normalized card JSON (all faces, mana cost, typeline, oracle text, stats, set).
  - Keep the prompt prefix identical per deck so repeated single-card calls stay fast and caching-friendly (enable Gemini context caching later only if benchmarks show it saves cost/latency).
- **Structured JSON output (per card):**
  - `chaff_check` (string, **generated first**): Explicit bear case—why this card might be cut compared to the deck's curve, existing cards in that role, or flex slots.
  - `bucket`: `"Staple"` | `"Sleeper"` | `"Skip"`
  - `pivot` (bool): Whether the card specifically serves the deck's planned pivot.
  - `score` (integer `1`–`10`): Single calibrated deck-fit rating (1–4 chaff/outclassed, 5–6 niche/speculative/situational worth watching, 7–8 genuine upgrade/strong contender, 9–10 slam-dunk staple or irreplaceable synergy).
  - `role` (optional string): Which deck role/slot the card would fill (e.g., `Removal`, `Protection`, `Landfall Payoff`).
  - `replaces` (optional string): Existing card / flex slot it would compete with.
  - `summary` (1–2 concise sentences): Why it fits (or why it's a sleeper).
- **Python-derived flags (not LLM-generated):**
  - `provisional` (bool): True when `released_at > today` or Scryfall legality hasn't finalized yet (so the UI can badge early spoiler reads and Python knows to check for `oracle_hash` updates after release).
  - **UI surfacing lenses (default thresholds, adjustable via filter):**
    - **FNM Draft / Spoiler view:** Show `score >= 5` (or any `Sleeper` / `pivot` tagged `>= 4`) so speculative picks to ask drafters for surface reliably.
    - **Upgrades / Online Order view:** Show `score >= 7` (default), filterable down to `1` and up to `10`.
- **Idempotency & retry:**
  - Key evaluations on **`(deck_id, oracle_id, oracle_hash)`** (storing `rubric_hash`, `snapshot_hash`, `provider`, and `model` as metadata columns). Skip an eval whenever `(deck_id, oracle_id, oracle_hash)` already exists—unless `force_reeval` is set.
  - Write immediately after each card evaluation succeeds so partial runs always save progress.
  - Exponential backoff on HTTP `429` / transient LLM or Scryfall errors; clean exit with saved progress if daily quota is exhausted.

### 5.6 Triage State & UI Behavior
- **Initial per-card, per-deck triage statuses (`card_triage`):**
  - `new` (default; implicit if no row exists)
  - `watch` (ask for at FNM draft / keep an eye on)
  - `ordered` (bought / acquired / in transit)
  - `dismissed` (hidden from default views)
  - *Note:* Store status as a simple text column with a small UI config list rather than a rigid Postgres enum, so statuses can be added, renamed, or tweaked effortlessly once the user starts living in the app.
- **Triage rule on text updates:** Statuses persist across release/finalization as long as `oracle_hash` is unchanged. **If `oracle_hash` actually changes** after triage, re-evaluate the card, attach a `"Text updated"` badge, and **resurface it** for re-check (preserving the prior triage status for reference rather than silently keeping it buried).
- **Core UI screens (mobile-first SvelteKit):**
  1. **FNM Draft / Spoilers:** Filter by set code (defaulting to newest/active spoiler set) and deck(s). Shows card image (Scryfall URL), bucket badge, score, role/slot, provisional flag, bear-case summary (`chaff_check`), and one-tap status buttons (`Watch`, `Dismiss`).
  2. **Upgrades / Full Set:** Higher default score filter (`≥ 7`), filter by deck, release month/set, bucket (`Staple`/`Sleeper`), `role`, `pivot`, and status (hiding `dismissed` by default). Shows `replaces` candidate and price hint if present.
  3. **Backfill & Runs:** Shows `% complete` per `YYYY-MM` month and `set_code`, plus last run stats (cards fetched, pre-filtered, evaluated, errors, provider/model).
  4. **Deck Sync:** Paste or upload Moxfield export (text/CSV), review `+added / -cut` diff, optionally edit card role tags, and save to DB (with optional commit back to `snapshots/` in git).
  5. **Card detail drawer/modal:** Full Oracle text (all faces), `chaff_check`, `role`, `replaces`, Scryfall link, deck rubric tags, and triage controls across all decks that flagged that card.
- **Auth:** Google OAuth restricted to `ALLOWED_EMAIL`, issuing an `HttpOnly`, `Secure` session cookie. All reads and writes require login.

### 5.7 Initial Deck Roster (All Commander)
All 10 decks are **Commander** (`format` stays configurable in `manifest.json` so non-Commander formats remain possible later). Rollout order below is purely our build plan (not stored as a `tier` field on the deck):
- **First wave (Moxfield lists + initial deck ethos ready):** Arcades, Killian, Shelob, Toph *(tracking pivot to Toph, Hardheaded Teacher)*. Exact commander card names (and any Partner/pivot color-identity rules) are entered when seeding `decks/manifest.json`.
- **Second wave (remaining active decks):** Valgavoth, Anje, Sythis, Minn *(illusion-tribal pivot)*, Neheb *(trim list first)*, Jace *(needs Moxfield list)*.

### 5.8 Repository Layout
```text
mtg-card-scout/
├── .github/workflows/scout.yml      # Scheduled + manual workflow_dispatch
├── decks/
│   ├── manifest.json                # Deck metadata, format, color identity, opt-in hard_rejects
│   ├── <deck>.md                    # Concise testable deck rubrics
│   └── <deck>.roles.json            # Optional manual/imported card-role map
├── snapshots/                       # Moxfield exports (text/CSV), updated via Deck Sync or CLI
├── scripts/
│   ├── scout.py                     # CLI entry point (scheduled / manual / backfill)
│   ├── import_deck.py               # CLI Moxfield paste/CSV import + diff helper
│   ├── scryfall.py                  # Scryfall query, pagination, normalization, oracle_hash
│   ├── filters.py                   # Deterministic per-deck pre-filter + decklist diff
│   ├── evaluator.py                 # Provider-agnostic eval interface + Gemini adapter + retries
│   └── db.py                        # Neon Postgres schema, upserts, fixed-size queue queries
├── web/                             # SvelteKit (TypeScript) mobile-first UI + API routes (Vercel)
├── tests/                           # Unit tests (filters, diff, hashing, queue priority, import parser)
└── docs/superpowers/specs/
```

### 5.9 Secrets & Environment Variables
- **GitHub Actions:** `DATABASE_URL` (Neon), `LLM_PROVIDER` (default `gemini`), `LLM_MODEL` (or `GEMINI_MODEL`), `GEMINI_API_KEY`, optional `SCRYFALL_USER_AGENT`, `MAX_EVALS_PER_RUN`, `EVAL_BATCH_SIZE`, `BACKFILL_FLOOR`.
- **Vercel (Web Host):** `DATABASE_URL` (Neon, via Marketplace integration), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ALLOWED_EMAIL`, `SESSION_SECRET`, optional `GITHUB_SNAPSHOT_TOKEN` (fine-grained PAT with `contents:write` for committing Deck Sync exports to `snapshots/`), and (when V2 trigger button lands) `GITHUB_DISPATCH_TOKEN` (`actions:write` on this repo).

## 6. Left to the Builder

- Exact Neon Postgres DDL, indexes, and migration script (preserving uniqueness on `(deck_id, oracle_id, oracle_hash)`, sticky triage rows, and flexible text status column).
- Exact Scryfall `/sets` heuristic for active spoiler windows (e.g., `released_at` within upcoming/recent window + `set_type` filters), verified against live Scryfall responses during implementation.
- Exact Moxfield export parsing (checking real CSV/text exports for whether custom `#tags`/roles are included, plus DFC names like `Front // Back`, commanders, and sideboards/maybeboards).
- Context caching vs plain repeated prefix for Gemini calls (benchmark token cost/latency with `google-genai` once the key is created).
- Exact schedule cadence (daily vs weekly cron) and default `MAX_EVALS_PER_RUN` tuned to free-tier rate limits.
- Exact SvelteKit auth wiring (lightweight direct Google OAuth callback + signed cookie vs `@auth/sveltekit`).
- Exact visual design system for the mobile UI (dark/light theme, card grid vs compact list density).

## 7. Calls Made by Me (Quick Check Before Approval)

- **No LLM `mode`:** Evaluations run once per `(deck_id, oracle_id, oracle_hash)`; `provisional` is computed in Python and visibility thresholds (`>= 5` / Sleeper/pivot `>= 4` for FNM view, `>= 7` for upgrades view) live in Python/UI.
- **Fixed-size queue:** `MAX_EVALS_PER_RUN` newest unanalyzed `(card, deck)` pairs per run, keeping `set_code` and `YYYY-MM` purely as UI filtering/progress metadata.
- **Processing order:** Deck-by-deck within the current priority slice (better caching and finishes complete decks sooner).
- **Rubric/snapshot changes:** Separate `rubric_hash` and `snapshot_hash`, forward-only by default, with a manual `force_reeval` override.
- **Flexible triage statuses:** Starting with `new`, `watch`, `ordered`, `dismissed` as plain text (not a locked DB enum) so statuses can evolve with real usage.
- **Scryfall query split:** `game:paper is:firstprinting legal:{format}` for released/backfill cards; targeted `set:<code> is:firstprinting game:paper` (with basic non-playable exclusions) for unreleased spoiler sets where Scryfall hasn't finalized legality yet.
- **Card roles:** Stored in `deck_cards` (and optional `<deck>.roles.json`) — auto-imported from Moxfield tags when present in the export, and editable manually otherwise.
