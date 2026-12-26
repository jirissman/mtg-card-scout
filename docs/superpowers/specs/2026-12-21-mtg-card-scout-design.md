# `mtg-card-scout` Design Document

**Date:** 2026-12-21
**Status:** V1 scope confirmed in design review
**Size:** Project (multi-part pipeline, database, and mobile-friendly web UI)

**Domain terms:** [Glossary](../../../GLOSSARY.md)

---

## 1. Intent & Why

Magic releases far too many cards to review by hand. The user runs roughly 10 Commander decks (many with unusual, commander-specific synergies that EDHREC popularity misses), making manual set-by-set reviews unsustainable.

`mtg-card-scout` automates scouting across **every paper-legal first-printing card** without flooding the user with draft chaff, so they can:

1. **Before/during a draft (Draft Watchlist):** Pull up a wider, more speculative watchlist on their phone to see what cards to ask other drafters for—even when early Scryfall Oracle text is still provisional.
2. **After a set releases (Upgrades):** Review a tighter list of genuine upgrades worth ordering online, scored against the real decklist, card roles, and flex slots.
3. **Between releases (Backfill):** Steadily crawl backward through older paper-legal releases in fixed-size batches (newest unanalyzed cards first) to catch cards missed previously without spiky release-month loads.

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- Scout **100% of paper-legal first-printing Magic cards** (main sets, Commander precons, Universes Beyond, Secret Lair, Jumpstart, bonus sheets, promos, etc.), counting either an eligible card's evaluation or a recorded filter outcome for each active deck. The Draft Watchlist also covers reprints in the draft set.
- Score every candidate card directly against each active deck's rules, current decklist, and **per-card roles/slots**—never gating on EDHREC popularity.
- Run **per-card (or tiny configurable batch)** LLM evaluations with **bear-case-first reasoning** (`chaff_check` before score) for high-signal evaluations instead of dumping entire sets into one prompt.
- Produce **one stable, mode-independent evaluation per card** (and `oracle_hash`); let Python and the web UI apply looser surfacing thresholds for the Draft Watchlist and tighter thresholds for online ordering.
- Catch both obvious staples (`Staple`) and weird synergy gems (`Sleeper`).
- Persist evaluations, backfill progress, deck roles/snapshots, and **per-card, per-deck triage statuses** (starting simple: `new`, `watch`, `ordered`, `dismissed`, easy to evolve as the product gets used) in a lightweight hosted Postgres database synced across phone and desktop.
- Re-evaluate eligible cards when gameplay changes (e.g., provisional spoiler text finalized differently), without losing triage history or repeating committed evaluations.
- Provide an easy **paste/upload Moxfield export + diff** workflow (in the web UI and CLI) so keeping decklists in sync with Moxfield doesn't require building a Moxfield clone or relying on fragile scraping.
- Leave a clean hook to trigger an on-demand set evaluation from the UI before a draft (deferred from V1 UI, supported by the workflow design).

### Non-Goals
- Automatic live scraping of Moxfield (no official public API; blocked by Cloudflare—use the paste/upload export flow instead).
- Deckbuilding automation (e.g., auto-generating complete 100-card lists or mana bases).
- Price-tracking engine or cart checkout integration (basic Scryfall metadata/price display is optional, not a core system).
- Multi-user accounts, social features, or public sharing.
- GitHub Issue creation for card alerts (replaced by the web UI and DB).
- Deliberate rescoring of unchanged cards in V1, whether for one card or a historical batch.

### Anti-Goals (failures even if the code technically works)
- **Dropping sleepers via naive global Python filters:** Rejecting all vanilla creatures or high-mana-value cards globally would silently kill cards decks actually want (e.g., high-toughness walls in Arcades, madness cards in Anje).
- **Skipping finalized cards because of a spoiler pass:** A provisional pre-release evaluation must be flagged as provisional and re-evaluated if its `oracle_hash` changes on release.
- **Drowning the user in noise:** Dumping an entire backfill backlog in one run, spamming reprints, or surfacing unvetted draft chaff on the upgrades view.
- **Repeating committed LLM work:** Resume from saved evaluations after a timeout, crash, or rate limit. An unchanged card does not get scored again on release. A provider call with no committed result may be retried.
- **Whole-set LLM prompts:** Evaluating dozens or hundreds of cards in a single prompt degrades reasoning quality and skips cards in the middle.
- **Hard vendor lock-in on the LLM:** Swapping LLM providers later must not require rewriting the pipeline, database schema, or UI.

## 3. Constraints

- Solo operator, zero-to-near-zero hosting budget (prefer generous free tiers).
- Mobile-first readability for checking draft targets at an LGS, plus desktop usability for ordering singles and pasting Moxfield deck updates.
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

**Why Option 1 won:** Per-card/tiny-batch LLM evaluation across 100% of paper-legal cards means long-running, rate-limited loops with retries. GitHub Actions handles those cleanly at $0, pairs naturally with Python, and lets the SvelteKit app on Vercel stay fast and minimal while keeping a straightforward `workflow_dispatch` path for an on-demand set run later.

## 5. Architecture & Decisions

### 5.1 System Overview

```text
GitHub Actions (daily/weekly cron + manual dispatch: set_code / month / decks / max_evals)
  → Python pipeline (scripts/scout.py)
      1. Scryfall ingestion (first printings, draft-set membership, eligibility reconciliation, polite throttling)
      2. Queue selector (draft first printings → draft reprints → gameplay updates → newest unfinished backfill pairs; separate evaluation and scan caps)
      3. Deterministic per-deck pre-filter (format legality, color identity, decklist diff, deck-specific hard rejects)
      4. Per-card / tiny-batch LLM structured JSON eval via provider adapter (default: Gemini; bear case first: chaff_check → bucket + score + slot)
      5. Immediate checkpoint upsert into Neon Postgres (resumable on error/rate limit)
      6. Optional Markdown snapshot report written as workflow artifact or repo summary
  ↕
Neon Serverless Postgres (cards, set membership, filter outcomes, deck_evals, card_triage, live decklists/roles, runs)
  ↕
SvelteKit Web App on Vercel (mobile-first UI + server API routes, Google OAuth + ALLOWED_EMAIL allowlist)
  - Draft Watchlist (filter by set, looser Python/UI threshold)
  - Upgrades (tighter threshold, deck/bucket/score/role filters)
  - Backfill & Progress view (progress % by YYYY-MM / set_code + last run stats)
  - Deck Sync (paste or upload Moxfield text/CSV export → preview +added / -cut diff → save + optional GitHub commit)
  - Per-card, per-deck triage actions: new | watch | ordered | dismissed (extensible)
  - (V2 hook) "Evaluate set now" button → POST /api/trigger-run → GitHub workflow_dispatch
```

### 5.2 Stack Choices
- **Database:** **Neon (serverless Postgres)** — scale-to-zero free tier (1 GB storage, plenty for card metadata + evals across all decks), instant branching, standard `psycopg` in Python, `@neondatabase/serverless` (or Drizzle/`pg`) in SvelteKit, native Vercel Marketplace integration. (All browser access goes through SvelteKit server routes/loads so `DATABASE_URL` never reaches the client.)
- **Web UI + API Routes:** **SvelteKit (TypeScript)** deployed on **Vercel** (`@sveltejs/adapter-vercel`) — mobile-first layout, server-side API routes and form actions.
- **Auth:** **Google OAuth** restricted to an explicit single-user allowlist (`ALLOWED_EMAIL`), issuing an `HttpOnly`, `Secure` signed session cookie protecting all reads, writes, deck imports, and future trigger endpoints.
- **Pipeline:** **Python 3.12** using a thin LLM provider interface (`google-genai` default adapter), `httpx` (Scryfall client with caching & rate-limit delay), and `psycopg` (Neon Postgres).
- **Deck config & snapshots:** Git holds public rubrics, manifest rules, and optional seed or mirror snapshots. Neon is authoritative for the live decklist and roles after the first successful import. Track **`rubric_hash`** (from the rubric and manifest rules) and **`snapshot_hash`** (from the current scouting list and its roles) separately.
- **Forward-only rubric/snapshot updates:** Recheck eligibility when deck inputs change. Hide newly ineligible recommendations, retain triage history, and mark still-eligible evaluations made against an older rubric or snapshot as stale. New evaluations use current context; V1 does not deliberately rescore unchanged cards.

### 5.3 Scryfall Scope, Queueing, and Backfill Logic
- **Card universe:**
  - **Released / backfill queries (clean, format-parameterized):**
    `game:paper is:firstprinting legal:commander` (using `legal:{format}` from each deck's manifest when adding non-Commander formats later). Scryfall's `legal:<format>` automatically excludes tokens, art series, emblems, digital-only cards, acorn/funny cards, and banned cards.
  - **Draft sets:** Query the active draft sets and manual `set_code` targets for paper set membership, **without** `is:firstprinting`. Exclude non-playable extras, and do not require format legality in the discovery query for unreleased spoilers. Use the printing's set for Draft Watchlist membership and the card's original paper release for backfill attribution. Store both without replacing first-printing metadata when a reprint is ingested. Eligible reprints reuse current-revision evaluations or join the queue if unscored.
  - **Eligibility reconciliation:** Refresh known cards' release and legality data separately from discovery so a previously legal card that stops matching `legal:{format}` is still updated. A `not_legal` card can be evaluated provisionally only while unreleased. Upgrades always requires a released, currently legal card.
  - Preserve all faces for DFCs/split/adventure cards in the normalized card record.
- **Gameplay fingerprint (`oracle_hash`):** Deterministic hash of canonical gameplay fields (all face names, mana costs, type lines, Oracle text and stats, layout, keywords, color identity). Excludes legalities, release state, and printing metadata. A change in eligibility alone does not invalidate an evaluation or create a `"Text updated"` badge.
- **Fixed-size evaluation queue (even load):**
  - Cap LLM evaluation work at `MAX_EVALS_PER_RUN` card/deck submissions (including retried work), independently of the bound on scanned pairs. Checkpoint deterministic filter outcomes so rejected pairs do not refill every run. Revisit those outcomes when relevant gameplay, eligibility, or deck inputs change.
  - Backfill progress measures first-printing card × active-deck pairs in the tracked corpus. A pair is complete when it has a valid filter outcome or a reusable evaluation for the current gameplay revision. Reprint membership does not create another pair in the progress denominator.
- **Run priority (one bounded run at a time):**
  1. **Draft-set first printings**, then **eligible unscored draft-set reprints** in the active window or an explicitly targeted set.
  2. **Gameplay updates:** Eligible cards whose current `oracle_hash` has not been evaluated. If gameplay is unchanged, reconcile provisional/release status separately without an LLM call.
  3. **Backfill:** Newest unfinished pairs first within the deck slice (`released_at DESC, oracle_id`), respecting optional `BACKFILL_FLOOR` (unset = open-ended backward crawl).
- **Deck-by-deck execution:** Finish the active deck slice in each tier before switching decks. Resume unfinished slices on later scheduled runs instead of restarting in manifest order; genuinely higher-priority work can still run first.
- **Manual dispatch overrides:** Accept optional `set_code` (draft-set membership), `month` (`YYYY-MM`, first-printing month), `decks` (subset), and `max_evals`. Manual runs persist results and advance progress. Browsing a set in the web app never starts work.

### 5.4 Deck Config, Roles, Moxfield Import & Deterministic Pre-Filter
- **`decks/manifest.json`:** Per-deck metadata (no rollout `tier` field—deck rollout order is just a planning note):
  - `id`, `name`, `active` (bool), `format` (e.g., `commander`; keeps legality/banlist/singleton rules format-agnostic)
  - `commander` / `color_identity` (array of W/U/B/R/G when format uses it)
  - `bracket` (optional, Commander bracket limit)
  - `snapshot_path` (git seed used only before the first live import; mark the deck `unverified` if neither source provides a decklist)
  - `rubric_path` (`decks/<deck>.md`)
  - `hard_rejects` (explicit opt-in structured rules only—e.g., `max_mv` with `bypass_on_keywords`/`bypass_on_oracle_regex`, disallowed land patterns)
- **Per-card deck roles (`deck_cards`):**
  - Store each card currently in a deck alongside optional **role/slot tags** (e.g., `Ramp`, `Removal`, `Card Draw`, `Protection`, `Finisher`, `Synergy Piece`, `Flex`) and an optional short note.
  - When importing a Moxfield export, parse tags automatically if present (to be verified against a real Moxfield CSV/text export during implementation). Where tags aren't exported or aren't maintained in Moxfield, allow simple optional editing in the web UI or a sidecar file (`decks/<deck>.roles.json`) so the evaluator always knows what slot each card fills.
- **Moxfield Update Workflow (Paste/Upload + Diff):**
  - Both an authenticated **Deck Sync** page in the SvelteKit app and a matching CLI helper (`scripts/import_deck.py`):
    1. Paste Moxfield text export or upload CSV export (handles commanders, mainboard, sideboards/maybeboards, DFC `Front // Back`).
    2. Preview exact diff (`+Added`, `-Cut`, `~Role/Tag changes`) and report any row errors. A partial replacement requires explicit confirmation after showing errors and resulting cuts; never save an empty parse. When tags are absent, preserve roles on retained cards unless explicitly edited.
    3. Save the list and roles to Neon transactionally. Optionally mirror the saved list **and roles** to `snapshots/` via the GitHub API (`GITHUB_SNAPSHOT_TOKEN`); report mirror failure separately without undoing a successful live save.
- **`decks/<deck>.md`:** Concise, testable rubric (constraints and triggers, not prose):
  - **Game plan:** Win condition, target speed, typical mana available.
  - **Hard rejects:** Curve caps, land rules (e.g., no tapped/Pathway/Tangoland fillers in Arcades), bracket limits.
  - **Sleeper triggers:** Niche interactions that bypass generic mana-value penalties (e.g., 1-mana protection for Killian, fight/bite for Shelob, earthbending/landfall for Toph).
  - **Flex slots & role expectations:** Cards/slots currently under review so upgrades have a clear bar to beat.
  - **Pivot note (optional):** e.g., Toph → *Toph, Hardheaded Teacher*; Minn → illusion-tribal pivot.
- **Deterministic pre-filter rules (Python, before LLM):**
  1. Card must be legal in the deck's `format` (allow `not_legal` *only* when the card's set is unreleased so Scryfall legality lag doesn't drop brand-new spoilers).
  2. Color identity subset check (for Commander decks).
  3. Exact card-name diff against the live decklist (for Commander, only commanders and mainboard count for filtering and scoring context; retain other boards for import and diff). Skip the diff only if the deck is marked `unverified`, flagging evals accordingly.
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
  - `provisional` (bool): Distinguishes an early spoiler assessment from a confirmed, released card. Reconcile this state separately from `oracle_hash`.
  - **UI surfacing lenses (default thresholds, adjustable via filter):**
    - **Draft Watchlist:** Show `score >= 5` (or any `Sleeper` / `pivot` tagged `>= 4`) so speculative picks to ask drafters for surface reliably.
    - **Upgrades:** Show released, currently legal cards with `score >= 7` by default, filterable from `1` to `10`.
- **Idempotency & retry:**
  - Key evaluations on **`(deck_id, card_id, gameplay_revision)`** (storing `rubric_hash`, `snapshot_hash`, `provider`, and `model` as metadata). Reuse an existing evaluation for that key. Views use the current gameplay revision, not a superseded evaluation.
  - Checkpoint each successful result immediately. Serialize runs; if the runner loses a provider response or exits before committing the result, that uncommitted call can be repeated.
  - Exponential backoff on HTTP `429` / transient LLM or Scryfall errors; clean exit with saved progress if daily quota is exhausted.

### 5.6 Triage State & UI Behavior
- **Initial per-card, per-deck triage statuses (`card_triage`):**
  - `new` (default; implicit if no row exists)
  - `watch` (keep an eye on)
  - `ordered` (bought / acquired / in transit)
  - `dismissed` (hidden from default views)
  - *Note:* Store status as a simple text column with a small UI config list rather than a rigid Postgres enum, so statuses can be added, renamed, or tweaked effortlessly once the user starts living in the app.
- **Triage rule on text updates:** Finalization alone never changes triage. If a previously triaged card receives a current evaluation for changed gameplay, resurface it with `"Text updated"` in the main view, retaining its prior status. Bypass default score and dismissal filters, but respect eligibility, release requirements, and the selected set/deck. Only a triage action on the current revision clears the review flag.
- **Core UI screens (mobile-first SvelteKit):**
  1. **Draft Watchlist:** Filter by draft-set membership (defaulting to newest/active draft set) and deck(s). Shows card image (Scryfall URL), bucket badge, score, role/slot, provisional flag, bear-case summary (`chaff_check`), and one-tap status buttons (`Watch`, `Dismiss`).
  2. **Upgrades:** Higher default score filter (`≥ 7`), filter by deck, release month/set, bucket (`Staple`/`Sleeper`), `role`, `pivot`, and status (hiding `dismissed` by default). Shows `replaces` candidate and price hint if present.
  3. **Backfill & Runs:** Shows `% complete` per `YYYY-MM` month and `set_code`, plus last run stats (cards fetched, pre-filtered, evaluated, errors, provider/model).
  4. **Deck Sync:** Paste or upload Moxfield export (text/CSV), review `+added / -cut` diff, optionally edit card role tags, and save to DB (with optional commit back to `snapshots/` in git).
  5. **Card detail drawer/modal:** Full Oracle text (all faces), `chaff_check`, `role`, `replaces`, Scryfall link, deck rubric tags, and triage controls across all decks that flagged that card.
- **Auth:** Google OAuth restricted to `ALLOWED_EMAIL`, issuing an `HttpOnly`, `Secure` session cookie. All reads and writes require login.

### 5.7 Initial Deck Roster (All Commander)
All 10 decks are **Commander** (`format` stays configurable in `manifest.json` so non-Commander formats remain possible later). Rollout order below is purely our build plan (not stored as a `tier` field on the deck):
- **First wave (Moxfield lists + initial deck ethos ready):** Arcades, Killian, Shelob, Toph *(tracking pivot to Toph, Hardheaded Teacher)*. Exact commander card names (and any Partner/pivot color-identity rules) are entered when seeding `decks/manifest.json`.
- **Second wave (remaining active decks):** Valgavoth, Anje, Sythis, Minn *(illusion-tribal pivot)*, Neheb *(trim list first)*, Jace *(needs Moxfield list)*.

**Pilot gate:** Before rolling out the rest of the first wave, use one real Commander deck, one draft set, and one real Moxfield export to prove the live workflow: find a card, persist triage, resume a capped run without repeating committed work, and import a revised list that the next run uses.

### 5.8 Repository Layout
```text
mtg-card-scout/
├── .github/workflows/scout.yml      # Scheduled + manual workflow_dispatch
├── db/
│   └── schema.sql                   # Shared Neon Postgres schema (used by scripts/ and web/)
├── decks/
│   ├── manifest.json                # Deck metadata, format, color identity, opt-in hard_rejects
│   ├── <deck>.md                    # Concise testable deck rubrics
│   └── <deck>.roles.json            # Optional manual/imported card-role map
├── snapshots/                       # Seed or mirror snapshots of decklists and roles
├── scripts/
│   ├── scout.py                     # CLI entry point (scheduled / manual / backfill)
│   ├── import_deck.py               # CLI Moxfield paste/CSV import + diff helper
│   ├── scryfall.py                  # Scryfall query, pagination, normalization, oracle_hash
│   ├── filters.py                   # Deterministic per-deck pre-filter + decklist diff
│   ├── evaluator.py                 # Provider-agnostic eval interface + Gemini adapter + retries
│   └── db.py                        # Neon Postgres connection, upserts, fixed-size queue queries
├── web/                             # SvelteKit (TypeScript) mobile-first UI + API routes (Vercel)
├── tests/                           # Unit tests (filters, diff, hashing, queue priority, import parser)
└── docs/superpowers/specs/
```

### 5.9 Secrets & Environment Variables
- **GitHub Actions:** `DATABASE_URL` (Neon), `LLM_PROVIDER` (default `gemini`), `LLM_MODEL` (or `GEMINI_MODEL`), `GEMINI_API_KEY`, optional `SCRYFALL_USER_AGENT`, `MAX_EVALS_PER_RUN`, `EVAL_BATCH_SIZE`, `BACKFILL_FLOOR`.
- **Vercel (Web Host):** `DATABASE_URL` (Neon, via Marketplace integration), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ALLOWED_EMAIL`, `SESSION_SECRET`, optional `GITHUB_SNAPSHOT_TOKEN` (fine-grained PAT with `contents:write` for committing Deck Sync exports to `snapshots/`), and (when V2 trigger button lands) `GITHUB_DISPATCH_TOKEN` (`actions:write` on this repo).

## 6. Left to the Builder

- Exact Neon Postgres DDL in `db/schema.sql`, indexes, and migration script (preserving uniqueness on `(deck_id, card_id, gameplay_revision)`, sticky triage rows, and flexible text status column).
- Exact Scryfall `/sets` heuristic for active spoiler windows (e.g., `released_at` within upcoming/recent window + `set_type` filters), verified against live Scryfall responses during implementation.
- Verify that the released discovery query actually finds the original paper release for cards with unusual release histories, including digital-first cards. Adjust discovery if needed to preserve the first-paper-printing scope.
- Exact Moxfield export parsing (checking real CSV/text exports for whether custom `#tags`/roles are included, plus DFC names like `Front // Back`, commanders, and sideboards/maybeboards).
- Context caching vs plain repeated prefix for Gemini calls (benchmark token cost/latency with `google-genai` once the key is created).
- Exact schedule cadence (daily vs weekly cron) and default `MAX_EVALS_PER_RUN` tuned to free-tier rate limits.
- Exact SvelteKit auth wiring (lightweight direct Google OAuth callback + signed cookie vs `@auth/sveltekit`).
- Exact visual design system for the mobile UI (dark/light theme, card grid vs compact list density).

## 7. Calls Made by Me (Quick Check Before Approval)

- **No LLM `mode`:** Evaluations run once per `(deck_id, card_id, gameplay_revision)`; `provisional` is computed in Python and visibility thresholds (`>= 5` / Sleeper/pivot `>= 4` for Draft Watchlist, `>= 7` for upgrades view) live in Python/UI.
- **Bounded queue:** Separate caps on LLM work and scanned pairs, durable filter outcomes, and resumption of unfinished deck slices within each priority tier.
- **Rubric/snapshot changes:** Separate `rubric_hash` and `snapshot_hash`; retain still-eligible older scores as stale and defer deliberate rescoring.
- **Flexible triage statuses:** Starting with `new`, `watch`, `ordered`, `dismissed` as plain text (not a locked DB enum) so statuses can evolve with real usage.
- **Scryfall query split:** Released first-printing discovery for Backfill, separate set membership for the Draft Watchlist including reprints, and independent eligibility reconciliation.
- **Deck Sync:** Neon is authoritative after the first live import; git seeds or mirrors the list and roles.
