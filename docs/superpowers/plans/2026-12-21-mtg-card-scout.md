# `mtg-card-scout` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `mtg-card-scout`: a scheduled/manual Python card-scouting pipeline backed by Neon Postgres and a mobile-first SvelteKit web app on Vercel protected by Google OAuth.

**Architecture:** A GitHub Actions Python 3.12 pipeline discovers paper-legal first printings, fetches draft-set membership (including reprints), and refreshes release and legality data separately. It checkpoints per-deck filter outcomes and mode-independent evaluations in Neon Postgres, with separate bounds for LLM work and scanned pairs. An authenticated SvelteKit app on Vercel serves the Draft Watchlist, Upgrades, triage, Backfill progress, and Neon-authoritative Deck Sync with optional GitHub mirroring.

**Tech Stack:** Python 3.12 (`httpx`, `psycopg[binary]`, `pydantic`, `google-genai`, `pytest`), Neon Serverless Postgres, GitHub Actions, SvelteKit (TypeScript, `@sveltejs/adapter-vercel`, `@neondatabase/serverless`, `vitest`).

**Spec:** [2026-12-21-mtg-card-scout-design.md](../specs/2026-12-21-mtg-card-scout-design.md)

## Global Constraints

- **No hardcoded `2022` floor:** Backfill steps backward from newest unanalyzed cards; `BACKFILL_FLOOR` is optional and unset by default.
- **No `tier` field on deck config:** `decks/manifest.json` uses `active: bool` only.
- **No LLM eval `mode`:** Evaluations run once per `(deck_id, oracle_id, oracle_hash)`; `provisional` is computed in Python and visibility thresholds (`>= 5` or `Sleeper`/`pivot` `>= 4` for Draft Watchlist; `>= 7` for Upgrades view) live in Python/UI.
- **Bear-case-first structured JSON:** LLM schema generates `chaff_check` before `bucket`, `pivot`, `score`, `role`, `replaces`, and `summary`.
- **Flexible triage statuses:** Start with `new`, `watch`, `ordered`, `dismissed` as plain `TEXT` (not a Postgres `ENUM`) driven by a single UI config list so statuses remain easy to evolve.
- **Provider-agnostic LLM layer:** Prompt, schema, retry logic, and DB persistence live outside the provider adapter (`LLM_PROVIDER`, default `gemini`, configurable `LLM_MODEL` / `GEMINI_MODEL`).
- **Single-user Google OAuth:** All reads, writes, deck imports, and future trigger routes require a valid `HttpOnly`, `Secure` signed session cookie belonging to `ALLOWED_EMAIL`. `DATABASE_URL` and secrets never reach client bundles.
- **Public repo hygiene:** Decklists, rubrics, and specs live in git; all keys, tokens, DB URLs, and OAuth secrets live strictly in GitHub Actions / Vercel env vars.
- **Polite Scryfall usage:** Always send `User-Agent` and `Accept: application/json` headers and throttle requests (≥ 100ms delay between API calls).
- **Forward-only rubric/snapshot updates:** Track `rubric_hash` and `snapshot_hash` separately. Hide newly ineligible cards and flag retained scores with stale context. No deliberate rescoring in V1.
- **Bounded execution:** One runner at a time; cap LLM card/deck submissions (including retried work) at `MAX_EVALS_PER_RUN` and bound scanned pairs separately. Resume unfinished deck slices, retaining committed evaluations and valid filter outcomes.
- **Live Deck Sync:** Once imported, Neon owns the decklist and roles. Git is a seed or optional mirror; the mirror does not determine whether the live save succeeded.
- **No live Moxfield scraping:** Use committed/imported text or CSV exports only.

## Review Focus

1. **Multi-face (DFC / split / adventure) cards:** Both `oracle_hash` normalization and Moxfield decklist diff must preserve all faces (`Front // Back`) and avoid dropping back-face oracle text, mana cost, or color identity. (Pinned in Tasks 2 & 3.)
2. **Gameplay vs. eligibility:** `not_legal` → `legal` with unchanged gameplay clears the provisional flag without rescoring or reopening triage. Gameplay changes can trigger re-evaluation and resurface a previously dismissed card. Detect a ban even if the card disappears from legal-card discovery. (Tasks 1, 2, 4, 6, 7 & 9.)
3. **Bounded, resumable work:** A capped or quota-exhausted run keeps committed results and filter outcomes, resumes unfinished deck slices, and retries only uncommitted work. Off-color cards cannot repeatedly fill the queue. (Tasks 5–7.)
4. **OAuth allowlist enforcement & client secret isolation:** Unauthenticated requests and Google accounts whose email ≠ `ALLOWED_EMAIL` must be denied (`401`/`403`) across all API routes and page loads; `DATABASE_URL` must stay server-only. (Pinned in Task 8.)
5. **Import safety and authority:** Empty parses cannot replace a live deck. Partial parses require explicit confirmation of row errors and resulting cuts. Retained roles survive tagless imports; the CLI and web use the same semantics. (Tasks 3, 6, 7 & 10.)
6. **Draft reprints:** Find a card by its draft-set printing without overwriting its original release metadata or double-counting Backfill. Reuse an existing evaluation; otherwise queue it before ordinary Backfill. (Tasks 2, 6, 7 & 9.)

---

## File Structure

- `pyproject.toml` — Python 3.12 dependencies (`httpx`, `psycopg[binary]`, `pydantic`, `google-genai`, `pytest`).
- `scripts/models.py` — Shared Pydantic/dataclass models (`Card`, `CardFace`, `DeckConfig`, `DeckCard`, `HardRejects`, `CardEval`, `EvalRecord`, `RunStats`).
- `scripts/config.py` — Load `decks/manifest.json`, `<deck>.md`, optional `<deck>.roles.json`, and compute `rubric_hash` / `snapshot_hash` / `oracle_hash`.
- `scripts/scryfall.py` — Polite Scryfall HTTP client, first-printing and draft-set queries, bounded eligibility refresh, pagination, normalization, and upcoming set detection.
- `scripts/moxfield.py` — Parse Moxfield text/CSV exports (including optional `#tags`/`Tags`), normalize DFC names, compute `+added / -cut / ~roles` diff.
- `scripts/import_deck.py` — CLI wrapper around `moxfield.py` + `db.py` to preview and apply live deck updates.
- `scripts/filters.py` — Deterministic per-deck pre-filter (format legality w/ unreleased spoiler allowance, color identity, decklist diff, opt-in `hard_rejects`).
- `scripts/evaluator.py` — Provider-agnostic `evaluate_cards` interface, bear-case-first prompt builder, retry/backoff handler, and `GeminiAdapter` (`google-genai`).
- `scripts/schema.sql` — Neon Postgres DDL for cards, draft-set membership, live decklists, evaluations, filter outcomes, triage, and run progress.
- `scripts/db.py` — Neon Postgres connection, migration runner, upserts, `provisional` reconciliation, text-update resurfacing, and fixed-size queue queries.
- `scripts/scout.py` — CLI entry point tying together Scryfall ingest → queue → pre-filter → evaluator → immediate checkpoint upsert → optional Markdown summary.
- `.github/workflows/scout.yml` — Scheduled cron + `workflow_dispatch` inputs (`set_code`, `month`, `decks`, `max_evals`).
- `decks/manifest.example.json`, `decks/example.md` — Template deck config/rubric ready to copy when seeding the first-wave decks (Arcades, Killian, Shelob, Toph).
- `web/` — SvelteKit TypeScript app (`@sveltejs/adapter-vercel`):
  - `web/src/lib/config/statuses.ts` — Editable status list (`new`, `watch`, `ordered`, `dismissed`).
  - `web/src/lib/server/db.ts` — Server-only Neon Postgres query module.
  - `web/src/lib/server/auth.ts` — Google OAuth flow + HMAC-signed `HttpOnly` cookie + `ALLOWED_EMAIL` check.
  - `web/src/lib/server/moxfield.ts` — Shared TS Moxfield parser & diff helper for the Deck Sync UI.
  - `web/src/lib/server/github.ts` — Optional GitHub snapshot mirror for saved decklists and roles.
  - `web/src/hooks.server.ts` — Global session guard requiring auth on all non-auth routes.
  - Routes: `/login`, `/auth/google`, `/auth/callback`, `/auth/logout`, `/` (Draft Watchlist), `/upgrades`, `/progress`, `/sync`, `/api/cards`, `/api/triage`, `/api/progress`, `/api/decks/[id]/preview`, `/api/decks/[id]/import`.
  - Components: `CardTile.svelte`, `CardDetailDrawer.svelte`, `StatusButtons.svelte`, `NavBar.svelte`.
- `tests/` — Pytest suite mirroring `scripts/`.

---

### Task 1: Project Scaffolding, Models, Config Loading & Hashing

**Files:**
- Create: `pyproject.toml`
- Create: `scripts/__init__.py`
- Create: `scripts/models.py`
- Create: `scripts/config.py`
- Create: `decks/manifest.example.json`
- Create: `decks/example.md`
- Test: `tests/test_config_and_hash.py`

**Interfaces:**
- Consumes: none.
- Produces:
  - `scripts/models.py`: `CardFace`, `Card`, `HardRejects`, `DeckConfig`, `DeckCard`, `CardEval`, `EvalRecord`, `RunStats` (Pydantic v2 `BaseModel`s).
  - `scripts/config.py`:
    - `compute_oracle_hash(card: Card) -> str` (SHA-256 hex digest of canonical gameplay fields, all faces sorted/ordered).
    - `compute_rubric_hash(rubric_text: str, deck: DeckConfig) -> str`
    - `compute_snapshot_hash(cards: list[DeckCard]) -> str`
    - `load_manifest(manifest_path: Path) -> list[DeckConfig]`
    - `load_deck_roles(roles_path: Path) -> dict[str, list[str]]`

- [ ] **Step 1: Write failing tests in `tests/test_config_and_hash.py`**

```python
from pathlib import Path
from scripts.models import Card, CardFace, DeckCard, DeckConfig, HardRejects
from scripts.config import compute_oracle_hash, compute_rubric_hash, compute_snapshot_hash, load_manifest

def test_oracle_hash_changes_on_back_face_text_change():
    base = Card(
        oracle_id="oid-1",
        name="Delver of Secrets // Insectile Aberration",
        layout="transform",
        released_at="2011-09-30",
        set_code="isd",
        set_name="Innistrad",
        mana_value=1.0,
        color_identity=["U"],
        keywords=["Flying"],
        legalities={"commander": "legal"},
        faces=[
            CardFace(name="Delver of Secrets", mana_cost="{U}", type_line="Creature — Human Wizard", oracle_text="Look at top.", power="1", toughness="1"),
            CardFace(name="Insectile Aberration", mana_cost="", type_line="Creature — Human Insect", oracle_text="Flying", power="3", toughness="2"),
        ],
    )
    changed = base.model_copy(deep=True)
    changed.faces[1].oracle_text = "Flying, vigilance"
    assert compute_oracle_hash(base) != compute_oracle_hash(changed)

def test_oracle_hash_ignores_non_gameplay_fields():
    c1 = Card(
        oracle_id="oid-2", name="Sol Ring", layout="normal", released_at="2025-01-01",
        set_code="aaa", set_name="Set A", mana_value=1.0, color_identity=[], keywords=[],
        legalities={"commander": "legal"}, image_url="https://example.com/1.jpg", price_usd="1.00",
        faces=[CardFace(name="Sol Ring", mana_cost="{1}", type_line="Artifact", oracle_text="{T}: Add {C}{C}.")],
    )
    c2 = c1.model_copy(update={"image_url": "https://example.com/2.jpg", "price_usd": "9.99", "set_code": "bbb"})
    assert compute_oracle_hash(c1) == compute_oracle_hash(c2)

def test_oracle_hash_survives_finalization_without_gameplay_changes():
    preview = Card(
        oracle_id="oid-3", name="Preview Card", layout="normal", released_at="2026-12-30",
        set_code="zzz", set_name="Preview Set", mana_value=1.0, color_identity=["W"],
        keywords=[], legalities={"commander": "not_legal"},
        faces=[CardFace(name="Preview Card", mana_cost="{W}", type_line="Instant", oracle_text="Draw a card.")],
    )
    released = preview.model_copy(update={"legalities": {"commander": "legal"}})
    assert compute_oracle_hash(preview) == compute_oracle_hash(released)

def test_rubric_and_snapshot_hashes_are_independent():
    deck = DeckConfig(id="arcades", name="Arcades", active=True, format="commander", color_identity=["G", "W", "U"], snapshot_path="snapshots/arcades.txt", rubric_path="decks/arcades.md", hard_rejects=HardRejects())
    r1 = compute_rubric_hash("wall tribal", deck)
    r2 = compute_rubric_hash("wall tribal + flicker", deck)
    s1 = compute_snapshot_hash([DeckCard(name="Wall of Omens", qty=1, board="mainboard", roles=["Card Draw"])])
    s2 = compute_snapshot_hash([DeckCard(name="Wall of Blossoms", qty=1, board="mainboard", roles=["Card Draw"])])
    assert r1 != r2 and s1 != s2 and r1 != s1

def test_manifest_rejects_unknown_fields_no_tier_column(tmp_path: Path):
    p = tmp_path / "manifest.json"
    p.write_text('[{"id":"arcades","name":"Arcades","active":true,"format":"commander","color_identity":["G","W","U"],"snapshot_path":"snapshots/arcades.txt","rubric_path":"decks/arcades.md"}]')
    decks = load_manifest(p)
    assert len(decks) == 1
    assert decks[0].active is True
    assert not hasattr(decks[0], "tier")
```

- [ ] **Step 2: Run pytest to verify it fails**

Run: `pytest tests/test_config_and_hash.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'scripts'`.

- [ ] **Step 3: Create `pyproject.toml`, `scripts/__init__.py`, `scripts/models.py`, `scripts/config.py`, `decks/manifest.example.json`, `decks/example.md`**

Key details:
- `pyproject.toml`: Python `>=3.12`, dependencies `httpx>=0.27`, `psycopg[binary]>=3.2`, `pydantic>=2.8`, `google-genai>=1.0`; optional dev dep `pytest>=8.0`; `[tool.pytest.ini_options]` with `pythonpath = ["."]`.
- `Card` derives `release_month` (`YYYY-MM`) from `released_at[:7]`.
- `HardRejects`: `max_mv: float | None = None`, `bypass_on_keywords: list[str] = []`, `bypass_on_oracle_regex: list[str] = []`, `disallowed_land_regex: list[str] = []`.
- `CardEval` fields **in order**: `chaff_check: str`, `bucket: Literal["Staple", "Sleeper", "Skip"]`, `pivot: bool`, `score: int` (`ge=1, le=10`), `role: str | None = None`, `replaces: str | None = None`, `summary: str`.
- `DeckConfig` explicitly has **no `tier` field** (`id`, `name`, `active`, `format`, `commander`, `color_identity`, `bracket`, `snapshot_path`, `rubric_path`, `hard_rejects`).
- `compute_oracle_hash` hashes canonical gameplay fields: `layout`, sorted `color_identity` and `keywords`, and ordered `faces` (`name`, `mana_cost`, `type_line`, `oracle_text`, `power`, `toughness`, `loyalty`, `defense`). Excludes `legalities`, provisional/release state, and printing metadata. `oracle_id` identifies the card separately.
- `compute_snapshot_hash` represents the scouting context (commander and mainboard cards and roles), not unrelated sideboard or maybeboard changes.
- `decks/manifest.example.json` and `decks/example.md` document the exact schema for Arcades/Killian/Shelob/Toph onboarding.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pytest tests/test_config_and_hash.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add pyproject.toml scripts/__init__.py scripts/models.py scripts/config.py decks/manifest.example.json decks/example.md tests/test_config_and_hash.py
git commit -m "feat: add core models, config loaders, and canonical hashing"
```

---

### Task 2: Scryfall Client, Card Normalization & Draft-Set Membership

**Files:**
- Create: `scripts/scryfall.py`
- Test: `tests/test_scryfall.py`

**Interfaces:**
- Consumes: `scripts.models.Card`, `scripts.models.CardFace`, `scripts.config.compute_oracle_hash`.
- Produces:
  - `build_released_query(fmt: str = "commander", backfill_floor: str | None = None) -> str`
  - `build_draft_set_query(set_code: str) -> str`
  - `normalize_scryfall_card(raw: dict) -> Card`
  - `is_active_spoiler_set(set_obj: dict, today: date, lookahead_days: int = 45, grace_days: int = 7) -> bool`
  - `is_card_provisional(card: Card, fmt: str, today: date) -> bool`
  - `class ScryfallClient`:
    - `__init__(self, user_agent: str = ..., min_interval_s: float = 0.12, client: httpx.Client | None = None)`
    - `fetch_sets(self) -> list[dict]`
    - `search_cards(self, query: str) -> list[Card]` (follows `has_more` / `next_page`, retries `429`/5xx with exponential backoff)
    - Refresh known cards' release and legality data in bounded batches independent of released-card discovery. Resolve original paper release metadata for a draft-set reprint not yet in the catalog.

- [ ] **Step 1: Write failing tests in `tests/test_scryfall.py`**

```python
from datetime import date
from scripts.scryfall import (
    build_released_query, build_draft_set_query,
    normalize_scryfall_card, is_active_spoiler_set, is_card_provisional,
)

def test_released_query_uses_legal_format_and_optional_floor():
    assert build_released_query("commander") == "game:paper is:firstprinting legal:commander"
    assert build_released_query("commander", "2024-01-01") == "game:paper is:firstprinting legal:commander date>=2024-01-01"

def test_draft_set_query_includes_reprints_and_spoilers():
    q = build_draft_set_query("dft")
    assert "set:dft" in q and "is:firstprinting" not in q and "game:paper" in q
    assert "legal:" not in q
    assert "-is:digital" in q and "-t:token" in q and "-layout:art_series" in q and "-layout:emblem" in q

def test_normalize_dfc_preserves_both_faces_and_image():
    raw = {
        "oracle_id": "dfc-1",
        "name": "Front // Back",
        "layout": "transform",
        "released_at": "2026-12-01",
        "set": "xyz",
        "set_name": "Test Set",
        "cmc": 2.0,
        "color_identity": ["U", "R"],
        "keywords": ["Flying"],
        "legalities": {"commander": "not_legal"},
        "card_faces": [
            {"name": "Front", "mana_cost": "{1}{U}", "type_line": "Creature", "oracle_text": "Transform.", "power": "1", "toughness": "3", "image_uris": {"normal": "https://img/front.jpg"}},
            {"name": "Back", "mana_cost": "", "type_line": "Creature", "oracle_text": "Flying.", "power": "4", "toughness": "2", "image_uris": {"normal": "https://img/back.jpg"}},
        ],
    }
    card = normalize_scryfall_card(raw)
    assert len(card.faces) == 2
    assert card.faces[1].oracle_text == "Flying."
    assert card.image_url == "https://img/front.jpg"
    assert card.oracle_hash != ""

def test_active_spoiler_set_and_provisional_flag():
    today = date(2026, 12, 21)
    assert is_active_spoiler_set({"code": "abc", "set_type": "expansion", "released_at": "2027-01-10", "digital": False}, today) is True
    assert is_active_spoiler_set({"code": "old", "set_type": "expansion", "released_at": "2024-01-10", "digital": False}, today) is False
    assert is_active_spoiler_set({"code": "dig", "set_type": "alchemy", "released_at": "2027-01-10", "digital": True}, today) is False

    unreleased = normalize_scryfall_card({
        "oracle_id": "u-1", "name": "New Card", "layout": "normal",
        "released_at": "2027-01-10", "set": "abc", "set_name": "ABC",
        "cmc": 2.0, "color_identity": ["W"], "keywords": [],
        "mana_cost": "{1}{W}", "type_line": "Instant", "oracle_text": "Draw.",
        "legalities": {"commander": "not_legal"},
    })
    assert is_card_provisional(unreleased, "commander", today) is True
    released_legal = unreleased.model_copy(update={"released_at": "2026-12-01", "legalities": {"commander": "legal"}})
    assert is_card_provisional(released_legal, "commander", today) is False
```

- [ ] **Step 2: Run pytest to verify it fails**

Run: `pytest tests/test_scryfall.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'scripts.scryfall'`.

- [ ] **Step 3: Implement `scripts/scryfall.py`**

Key details:
- `build_released_query`: `f"game:paper is:firstprinting legal:{fmt}"` plus optional `f" date>={backfill_floor}"`.
- Verify that released discovery and reprint resolution find the original paper release even for a digital-first card; adapt the discovery query if the starting syntax misses that case.
- `build_draft_set_query`: target the paper set without `is:firstprinting` or a legality gate, retaining non-playable exclusions. Preserve draft-set membership separately from first-printing release metadata. Verify against a real draft set containing both first printings and reprints.
- `is_active_spoiler_set`: rejects `digital=True` and non-paper set types (`alchemy`, `memorabilia`, `token`, `treasure_chest`, `vanguard`, `minigame`); accepts sets whose `released_at` is in `[today - grace_days, today + lookahead_days]`.
- Derive provisional state separately from the gameplay hash. Only unreleased draft candidates may bypass `not_legal` in the pre-filter; Upgrades requires known release and legal status.
- `ScryfallClient`: sends `User-Agent` (env `SCRYFALL_USER_AGENT` default `mtg-card-scout/0.1`) and `Accept: application/json`, throttles via `min_interval_s`, treats HTTP `404` on `/cards/search` as empty list (Scryfall returns `404` for zero matches), retries `429`/5xx.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pytest tests/test_scryfall.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/scryfall.py tests/test_scryfall.py
git commit -m "feat: add Scryfall client, card normalizer, and spoiler query helpers"
```

---

### Task 3: Moxfield Parser, Role Tags & Decklist Diff

**Files:**
- Create: `scripts/moxfield.py`
- Create: `scripts/import_deck.py`
- Test: `tests/test_moxfield.py`

**Interfaces:**
- Consumes: `scripts.models.DeckCard`.
- Produces:
  - `normalize_card_name(name: str) -> str` (lowercase, strips set/collector suffixes, normalizes ` // ` spacing).
  - `parse_moxfield_export(raw_text: str) -> ImportPreviewInput` (typed parsed cards and structured row errors; raises `ValueError` when no cards parse; preserves whether each export supplies role tags; handles commander/mainboard/other boards and DFC names).
  - `diff_deck_cards(old: list[DeckCard], new: list[DeckCard]) -> dict[str, list[dict]]` returning `{"added": [...], "removed": [...], "changed": [...]}` (including role, board, and quantity changes).
  - `apply_role_overrides(cards: list[DeckCard], overrides: dict[str, list[str]]) -> list[DeckCard]`.
  - `scripts/import_deck.py` CLI (`--deck <id> --file <path>` or stdin; dry-run preview; explicit live apply and separate partial-apply confirmation).

- [ ] **Step 1: Write failing tests in `tests/test_moxfield.py`**

```python
import pytest
from scripts.moxfield import parse_moxfield_export, diff_deck_cards, normalize_card_name, apply_role_overrides

def test_parse_text_export_with_commander_dfc_and_tags():
    raw = """
COMMANDER:
1 Arcades, the Strategist (M19) 212 #Commander

1 Wall of Omens (ROE) 53 #Card Draw #Ramp
1 Glasspool Mimic // Glasspool Shore (ZNR) 60 #Flex

SIDEBOARD:
1 Test Sideboard Card (M19) 1
"""
    cards = parse_moxfield_export(raw).cards
    names = {c.name for c in cards}
    assert "Arcades, the Strategist" in names
    assert "Wall of Omens" in names
    assert "Glasspool Mimic // Glasspool Shore" in names
    wall = next(c for c in cards if c.name == "Wall of Omens")
    assert wall.roles == ["Card Draw", "Ramp"]
    sb = next(c for c in cards if c.name == "Test Sideboard Card")
    assert sb.board == "sideboard"

def test_parse_csv_export_with_tags_column():
    raw = 'Count,Tradelist Count,Name,Edition,Condition,Language,Foil,Tags,Last Modified,Collector Number,Alter,Proxy,Purchase Price\n1,,Sol Ring,cmm,Near Mint,English,,Ramp,2026-01-01,1,False,False,\n'
    cards = parse_moxfield_export(raw).cards
    assert len(cards) == 1
    assert cards[0].name == "Sol Ring"
    assert cards[0].roles == ["Ramp"]

def test_empty_or_garbage_export_raises_value_error():
    with pytest.raises(ValueError):
        parse_moxfield_export("   \n\n  ")
    with pytest.raises(ValueError):
        parse_moxfield_export("not a real decklist at all")

def test_diff_and_role_overrides():
    old = parse_moxfield_export("1 Sol Ring #Ramp\n1 Old Card\n").cards
    new = parse_moxfield_export("1 Sol Ring #Mana\n1 New Card #Removal\n").cards
    diff = diff_deck_cards(old, new)
    assert [c["name"] for c in diff["added"]] == ["New Card"]
    assert [c["name"] for c in diff["removed"]] == ["Old Card"]
    assert [c["name"] for c in diff["changed"]] == ["Sol Ring"]

    overridden = apply_role_overrides(new, {normalize_card_name("New Card"): ["Spot Removal", "Flex"]})
    assert next(c for c in overridden if c.name == "New Card").roles == ["Spot Removal", "Flex"]
```

- [ ] **Step 2: Run pytest to verify it fails**

Run: `pytest tests/test_moxfield.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'scripts.moxfield'`.

- [ ] **Step 3: Implement `scripts/moxfield.py` and `scripts/import_deck.py`**

Key details:
- Auto-detect CSV by checking header line containing `Name` and `,`.
- Text line regex handles optional qty (`1` or `1x`), card name (preserving `//`), optional `(SET) 123` / `*F*` markers, and trailing `#Tag` tokens (grouping multi-word tags separated by `#`).
- Use real Moxfield export fixtures alongside synthetic cases. Include a mixed valid/invalid export, a card present on two boards, and a tagless import that preserves roles on retained cards. Reuse those fixtures for Task 10.
- Treat nonblank lines or CSV rows that fail the supported format as row errors rather than silently dropping them. Reject zero parsed cards. Show errors and the exact proposed cuts before accepting an explicit partial replacement. Preserve existing roles on retained cards when tags are absent; keep explicit edits distinct from missing tags.
- `import_deck.py` prints the diff and row errors without writing on `--dry-run`. Live apply requires Neon and delegates to Task 6's transactional replace. Defer wiring live apply until Task 6 exists; do not silently fall back to writing only a local snapshot.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pytest tests/test_moxfield.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/moxfield.py scripts/import_deck.py tests/test_moxfield.py
git commit -m "feat: add Moxfield text/CSV parser, role tags, and diff import CLI"
```

---

### Task 4: Deterministic Per-Deck Pre-Filter

**Files:**
- Create: `scripts/filters.py`
- Test: `tests/test_filters.py`

**Interfaces:**
- Consumes: `scripts.models.Card`, `scripts.models.DeckConfig`, `scripts.models.HardRejects`, `scripts.moxfield.normalize_card_name`.
- Produces:
  - `FilterResult` dataclass (`passed: bool`, `reason: str | None`).
  - `evaluate_prefilter(card: Card, deck: DeckConfig, owned_names: set[str], today: date, is_spoiler_set: bool = False) -> FilterResult` (`owned_names` contains normalized commander and mainboard names for Commander).

- [ ] **Step 1: Write failing tests in `tests/test_filters.py`**

```python
from datetime import date
from scripts.models import Card, CardFace, DeckConfig, HardRejects
from scripts.filters import evaluate_prefilter

def _deck(**kw):
    base = dict(id="arcades", name="Arcades", active=True, format="commander", color_identity=["G", "W", "U"], snapshot_path="s.txt", rubric_path="r.md", hard_rejects=HardRejects())
    base.update(kw)
    return DeckConfig(**base)

def _card(**kw):
    base = dict(oracle_id="c1", name="Test Wall", layout="normal", released_at="2025-01-01", set_code="tst", set_name="Test", mana_value=2.0, color_identity=["W"], keywords=["Defender"], legalities={"commander": "legal"}, faces=[CardFace(name="Test Wall", mana_cost="{1}{W}", type_line="Creature — Wall", oracle_text="Defender", power="0", toughness="5")])
    base.update(kw)
    return Card(**base)

def test_unreleased_spoiler_not_legal_passes_while_released_not_legal_fails():
    today = date(2026, 12, 21)
    deck = _deck()
    spoiler = _card(released_at="2027-01-15", legalities={"commander": "not_legal"})
    assert evaluate_prefilter(spoiler, deck, set(), today, is_spoiler_set=True).passed is True

    released_bad = _card(released_at="2024-01-15", legalities={"commander": "not_legal"})
    res = evaluate_prefilter(released_bad, deck, set(), today, is_spoiler_set=False)
    assert res.passed is False and res.reason == "not_legal"
    assert not evaluate_prefilter(released_bad, deck, set(), today, is_spoiler_set=True).passed

def test_banned_card_rejected_even_in_spoiler_set():
    res = evaluate_prefilter(_card(legalities={"commander": "banned"}), _deck(), set(), date(2026, 12, 21), is_spoiler_set=True)
    assert res.passed is False and res.reason == "not_legal"

def test_color_identity_and_owned_dfc_diff():
    today = date(2026, 12, 21)
    assert evaluate_prefilter(_card(color_identity=["R"]), _deck(), set(), today).reason == "color_identity"
    dfc = _card(name="Front // Back", color_identity=["U"])
    assert evaluate_prefilter(dfc, _deck(), {"front // back"}, today).reason == "already_in_deck"
    # Front-face-only name in snapshot still skips DFC cleanly
    assert evaluate_prefilter(dfc, _deck(), {"front"}, today).reason == "already_in_deck"

def test_hard_reject_max_mv_with_keyword_and_regex_bypass():
    deck = _deck(hard_rejects=HardRejects(max_mv=4, bypass_on_keywords=["Madness"], bypass_on_oracle_regex=["whenever you discard"]))
    assert evaluate_prefilter(_card(mana_value=6, keywords=[], faces=[CardFace(name="Big", oracle_text="Vanilla.")]), deck, set(), date(2026, 12, 21)).reason == "hard_reject:max_mv"
    assert evaluate_prefilter(_card(mana_value=6, keywords=["Madness"]), deck, set(), date(2026, 12, 21)).passed is True
    assert evaluate_prefilter(_card(mana_value=6, keywords=[], faces=[CardFace(name="Discard Payoff", oracle_text="Whenever you discard a card, draw.")]), deck, set(), date(2026, 12, 21)).passed is True

def test_unverified_deck_skips_decklist_diff():
    # Empty owned_names indicates unverified/missing snapshot; must still pass cleanly
    assert evaluate_prefilter(_card(), _deck(), set(), date(2026, 12, 21)).passed is True
```

- [ ] **Step 2: Run pytest to verify it fails**

Run: `pytest tests/test_filters.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'scripts.filters'`.

- [ ] **Step 3: Implement `scripts/filters.py`**

Checks strictly in order:
1. Format legality (`legal` passes; `not_legal` passes **only** for a draft-set spoiler before release; `banned`/`restricted` fail).
2. Color identity subset check (when `deck.format == "commander"` or `deck.color_identity` is non-empty).
3. Decklist diff (match full normalized name OR front-face normalized name before ` // ` against `owned_names`).
4. Per-deck explicit `hard_rejects` only (`max_mv` bypassed by `bypass_on_keywords` or `bypass_on_oracle_regex` across all faces; `disallowed_land_regex` applied only when `"Land"` appears in any face's `type_line`). **No global vanilla/curve filter.**

- [ ] **Step 4: Run tests to verify they pass**

Run: `pytest tests/test_filters.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/filters.py tests/test_filters.py
git commit -m "feat: add deterministic per-deck pre-filter with spoiler and bypass rules"
```

---

### Task 5: Provider-Agnostic LLM Evaluator & Gemini Adapter

**Files:**
- Create: `scripts/evaluator.py`
- Test: `tests/test_evaluator.py`

**Interfaces:**
- Consumes: `scripts.models.Card`, `scripts.models.CardEval`, `scripts.models.DeckCard`, `scripts.models.DeckConfig`.
- Produces:
  - `class QuotaExhaustedError(RuntimeError)`
  - `class LLMProvider(Protocol)`: `provider_name: str`, `model_name: str`, `evaluate_batch(self, system_prefix: str, user_payload: str) -> list[CardEval]`
  - `build_deck_prompt_prefix(deck: DeckConfig, rubric_text: str, deck_cards: list[DeckCard]) -> str` (groups decklist by role/slot; **never** includes spoiler/finalized `mode`)
  - `build_card_payload(cards: list[Card]) -> str` (all faces, stats, mana cost, type line, oracle text, keywords, set)
  - `evaluate_cards_with_retry(provider: LLMProvider, prefix: str, cards: list[Card], max_retries: int = 3, sleep_fn: Callable[[float], None] = time.sleep) -> list[CardEval]`
  - `class GeminiAdapter`: implements `LLMProvider` using current `google-genai` SDK structured output (verify exact `response_format` syntax against the installed `google-genai` package when implementing).
  - `create_provider(provider_name: str | None = None, model_name: str | None = None) -> LLMProvider` (reads `LLM_PROVIDER` default `"gemini"`, `LLM_MODEL` / `GEMINI_MODEL`, `GEMINI_API_KEY`).

- [ ] **Step 1: Write failing tests in `tests/test_evaluator.py`**

```python
import pytest
from scripts.models import Card, CardEval, CardFace, DeckCard, DeckConfig, HardRejects
from scripts.evaluator import (
    QuotaExhaustedError, build_deck_prompt_prefix, build_card_payload, evaluate_cards_with_retry,
)

class FakeProvider:
    provider_name = "fake"
    model_name = "fake-1"
    def __init__(self, outcomes):
        self.outcomes = list(outcomes)
        self.calls = 0
    def evaluate_batch(self, system_prefix, user_payload):
        self.calls += 1
        out = self.outcomes.pop(0)
        if isinstance(out, Exception):
            raise out
        return out

def _card():
    return Card(oracle_id="c1", name="Test Wall", layout="normal", released_at="2026-01-01", set_code="tst", set_name="Test", mana_value=2.0, color_identity=["W"], keywords=["Defender"], legalities={"commander": "legal"}, faces=[CardFace(name="Test Wall", mana_cost="{1}{W}", type_line="Creature — Wall", oracle_text="Defender", power="0", toughness="5")])

def test_prompt_prefix_groups_roles_and_omits_eval_mode():
    deck = DeckConfig(id="arcades", name="Arcades", active=True, format="commander", color_identity=["G", "W", "U"], snapshot_path="s.txt", rubric_path="r.md", hard_rejects=HardRejects())
    cards = [
        DeckCard(name="Wall of Omens", qty=1, board="mainboard", roles=["Card Draw"]),
        DeckCard(name="Sol Ring", qty=1, board="mainboard", roles=["Ramp"]),
    ]
    prefix = build_deck_prompt_prefix(deck, "Play cheap defenders.", cards)
    assert "Card Draw" in prefix and "Wall of Omens" in prefix
    assert "Ramp" in prefix and "Sol Ring" in prefix
    assert "spoiler" not in prefix.lower() and "finalized" not in prefix.lower()

def test_retry_recovers_from_transient_429_and_raises_on_quota_exhaustion():
    sleeps = []
    ev = CardEval(chaff_check="Solid 0/5 body.", bucket="Sleeper", pivot=False, score=7, role="Blocker", replaces=None, summary="Fits defender synergy.")
    p = FakeProvider([RuntimeError("429 Too Many Requests"), [ev]])
    res = evaluate_cards_with_retry(p, "prefix", [_card()], max_retries=3, sleep_fn=sleeps.append)
    assert res == [ev] and len(sleeps) == 1 and p.calls == 2

    p2 = FakeProvider([QuotaExhaustedError("daily quota")] * 4)
    with pytest.raises(QuotaExhaustedError):
        evaluate_cards_with_retry(p2, "prefix", [_card()], max_retries=2, sleep_fn=sleeps.append)
```

- [ ] **Step 2: Run pytest to verify it fails**

Run: `pytest tests/test_evaluator.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'scripts.evaluator'`.

- [ ] **Step 3: Implement `scripts/evaluator.py`**

Key details:
- Keep `chaff_check` first in the JSON schema instructions and `CardEval` model so bear-case reasoning precedes `bucket` and `score`.
- Stable prompt prefix per deck (same byte-for-byte text for every card evaluated against that deck) so caching stays hot.
- Exponential backoff on transient HTTP `429` / `503` / timeout errors; raise `QuotaExhaustedError` immediately (no retry loop) when a daily-quota signal appears so `scout.py` exits cleanly with saved progress.
- Pass the run's remaining evaluation budget through the retry path: debit each submitted card/deck pair before every provider request, including retries, and never retry beyond the cap. A failed or invalid response is not a completed evaluation.
- `GeminiAdapter` uses `google-genai` structured output (`CardEval` / `list[CardEval]` Pydantic schema) and checks `GEMINI_API_KEY`.
- `create_provider` fails loudly with a clear message mentioning Google AI Studio if `LLM_PROVIDER=gemini` and `GEMINI_API_KEY` is missing.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pytest tests/test_evaluator.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/evaluator.py tests/test_evaluator.py
git commit -m "feat: add provider-agnostic evaluator interface and Gemini adapter"
```

---

### Task 6: Neon Postgres Schema, Checkpointing, Triage & Queue Queries

**Files:**
- Create: `scripts/schema.sql`
- Create: `scripts/db.py`
- Modify: `scripts/import_deck.py` (wire live apply to the transactional replacement)
- Test: `tests/test_db.py`

**Interfaces:**
- Consumes: `scripts.models.Card`, `scripts.models.DeckCard`, `scripts.models.EvalRecord`, `scripts.models.RunStats`.
- Produces:
  - `scripts/schema.sql` tables:
    - `cards` (one row per `oracle_id`, with current gameplay/hash and legalities, plus original paper first-printing release metadata for Backfill)
    - `draft_set_cards` (membership keyed by set code and `oracle_id`; preserve draft-set printing metadata separately)
    - `deck_state` (whether a live list exists, current rubric and scouting snapshot hashes, and an import revision for preview/confirm consistency)
    - `deck_cards` (`deck_id`, `board`, `normalized_name`, `name`, `qty`, `roles JSONB`, `note`, `updated_at`, `PK(deck_id, board, normalized_name)`)
    - `pair_filter_outcomes` (one current outcome per deck/card pair, with decision and reason plus the gameplay, legality/release state, and deck inputs needed to decide whether it is still valid)
    - `deck_evals` (`deck_id`, `oracle_id`, `oracle_hash`, `chaff_check`, `bucket`, `pivot BOOLEAN`, `score INT`, `role`, `replaces`, `summary`, `unverified BOOLEAN`, `rubric_hash`, `snapshot_hash`, `provider`, `model`, `evaluated_at`, `PK(deck_id, oracle_id, oracle_hash)`)
    - `card_triage` (`deck_id`, `oracle_id`, `status TEXT` — NOT an enum!, `last_seen_oracle_hash`, `prior_status TEXT`, `needs_review BOOLEAN`, `updated_at`, `PK(deck_id, oracle_id)`)
    - durable scheduled deck-slice checkpoints per priority tier; `runs` with scan, submission and completed evaluation counts, errors, and stop reason
  - `class ScoutDB`:
    - `apply_schema(self) -> None`
    - Upsert canonical cards and draft-set memberships independently. Reconcile provisional state and legality from current source data without rewriting evaluation keys or triage.
    - `existing_eval_hashes(self, deck_id: str) -> dict[str, set[str]]` (maps `oracle_id -> {oracle_hash, ...}`)
    - `upsert_eval(self, ev: EvalRecord) -> None` (commit each evaluation and update any previously triaged pair's review state in the same transaction when its gameplay revision differs from the last triaged revision; do the same reconciliation when an older cached revision becomes current again).
    - Select bounded work by tier: draft first printings, then unscored draft reprints, gameplay updates, and newest unfinished Backfill. Use persisted deck slices and valid filter outcomes; manual targets share result checkpoints without resetting scheduled slice order.
    - Read authoritative deck state and cards; replace cards, roles and snapshot metadata in a transaction, rejecting saves confirmed against an outdated import revision.
    - `record_run(self, stats: RunStats) -> None`

- [ ] **Step 1: Write failing unit tests in `tests/test_db.py`**

Tests cover:
- Schema DDL has `PRIMARY KEY (deck_id, oracle_id, oracle_hash)` on `deck_evals` and `status TEXT` (no `CREATE TYPE` enum) on `card_triage`.
- The queue prioritizes draft first printings, eligible unscored draft reprints, gameplay updates, then newest unfinished Backfill per deck slice. A previously rejected off-color pair does not refill the queue, but a change in relevant eligibility inputs reopens it.
- The Backfill numerator counts a valid filter outcome or a reusable evaluation once per first-printing card × active-deck pair. Adding draft reprint membership does not inflate either count.
- A previously dismissed pair needs review when the evaluated gameplay revision differs from the last triaged revision; finalization or a legality-only change does not reopen it.
- Postgres integration tests using `TEST_DATABASE_URL`: exercise actual queue and progress queries, evaluation/triage transaction, and compare-and-replace deck import rollback. Run these against a test database as part of the pilot gate, even if unit-only runs skip them.

- [ ] **Step 2: Run pytest to verify it fails**

Run: `pytest tests/test_db.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'scripts.db'`.

- [ ] **Step 3: Create `scripts/schema.sql` and `scripts/db.py`**

Index the actual membership, revision, progress, and queue lookups. Keep queue and review policies unit-testable, but verify the SQL applies them on persisted data. Add a database-backed run lock shared by CLI and Actions; a second runner reports that another run is active instead of submitting duplicate work.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pytest tests/test_db.py -v`
Expected: PASS (live test skipped cleanly if `TEST_DATABASE_URL` unset).

- [ ] **Step 5: Commit**

```bash
git add scripts/schema.sql scripts/db.py scripts/import_deck.py tests/test_db.py
git commit -m "feat: add Neon Postgres schema, resurfacing logic, and fixed-size queue"
```

---

### Task 7: Pipeline Runner CLI (`scout.py`) & GitHub Actions Workflow

**Files:**
- Create: `scripts/scout.py`
- Create: `.github/workflows/scout.yml`
- Test: `tests/test_scout.py`

**Interfaces:**
- Consumes: `scripts.config`, `scripts.scryfall`, `scripts.moxfield`, `scripts.filters`, `scripts.evaluator`, `scripts.db`.
- Produces:
  - `run_scout(db, scryfall, provider, decks, *, max_evals: int, max_scanned_pairs: int, batch_size: int = 1, set_code: str | None = None, month: str | None = None, backfill_floor: str | None = None, today: date | None = None, trigger_source: str = "cli") -> RunStats`
  - CLI `python -m scripts.scout` flags: `--set-code`, `--month`, `--decks` (comma-separated), `--max-evals`, `--batch-size`, `--backfill-floor`, `--dry-run`, `--summary-out`.
  - `.github/workflows/scout.yml`: scheduled cron (daily at a quiet UTC hour, configurable) + `workflow_dispatch` inputs (`set_code`, `month`, `decks`, `max_evals`).

- [ ] **Step 1: Write failing tests in `tests/test_scout.py`**

- Run with a fake provider that succeeds on one card and exhausts quota on the next; assert the first result is committed before the second call and is not submitted on resume.
- Run with more pairs than either budget, including multiple filter rejects and a transient provider failure; assert scan and submission caps independently and resume an unfinished deck slice while allowing higher-priority work first.
- Finalize a spoiler with only a legality change: assert zero LLM calls, no triage change, and a cleared provisional flag. Then ingest a changed gameplay revision and assert one new evaluation.
- Add a draft printing of an evaluated card and an unscored reprint: assert reuse for the first, priority before Backfill for the second, and no change to their first-printing attribution.

- [ ] **Step 2: Run pytest to verify it fails**

Run: `pytest tests/test_scout.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'scripts.scout'`.

- [ ] **Step 3: Implement `scripts/scout.py` and `.github/workflows/scout.yml`**

Key details:
- Load the Neon decklist after the first live import; only fall back to `deck.snapshot_path` where no live import exists. If neither exists, mark the deck `unverified`. Use only commander and mainboard cards for Commander filtering and prompts. Publish the current rubric hash so the web can identify stale context.
- Check budget and runner lock before submitting work. Persist valid filter outcomes; commit each successful evaluation as soon as it is available. If a call is interrupted before commit, leave that pair eligible for retry; never undo earlier commits.
- Reconcile provisional status and legality separately, including known cards no longer found by the released legality query. Use actual draft-set membership for `--set-code` and first-printing month for `--month`.
- Optional `--summary-out <path>` writes a compact Markdown report attached as a GitHub Actions workflow artifact / step summary.
- `.github/workflows/scout.yml` uses Python 3.12; pass `DATABASE_URL`, `LLM_PROVIDER`, `LLM_MODEL`, `GEMINI_API_KEY`, `SCRYFALL_USER_AGENT`, `MAX_EVALS_PER_RUN`, `EVAL_BATCH_SIZE`, `BACKFILL_FLOOR` from repo secrets/vars. Provide a bounded scan default and document how to tune both limits.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pytest tests/ -v`
Expected: PASS (all Python unit tests green).

- [ ] **Step 5: Commit**

```bash
git add scripts/scout.py .github/workflows/scout.yml tests/test_scout.py
git commit -m "feat: add scout pipeline runner and GitHub Actions workflow"
```

---

### Task 8: SvelteKit Scaffolding, Neon Client & Google OAuth Allowlist Auth

**Files:**
- Create: `web/` SvelteKit TypeScript project (`package.json`, `svelte.config.js` w/ `@sveltejs/adapter-vercel`, `vite.config.ts`, `tsconfig.json`, `src/app.html`, `src/app.css`, `src/app.d.ts`)
- Create: `web/src/lib/server/db.ts`
- Create: `web/src/lib/server/auth.ts`
- Create: `web/src/hooks.server.ts`
- Create: `web/src/routes/login/+page.svelte`
- Create: `web/src/routes/auth/google/+server.ts`
- Create: `web/src/routes/auth/callback/+server.ts`
- Create: `web/src/routes/auth/logout/+server.ts`
- Test: `web/src/lib/server/auth.test.ts`

**Interfaces:**
- Consumes: Neon Postgres schema from `scripts/schema.sql`; env vars `DATABASE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ALLOWED_EMAIL`, `SESSION_SECRET`.
- Produces:
  - `web/src/lib/server/auth.ts`:
    - `createSessionCookie(email: string, secret: string, nowMs?: number) -> string` (HMAC-SHA256 signed payload with expiry)
    - `verifySessionCookie(token: string | undefined, secret: string, allowedEmail: string, nowMs?: number) -> { email: string } | null`
    - `isEmailAllowed(email: string | undefined, allowedEmail: string) -> boolean` (case-insensitive exact match, timing-safe comparison)
    - `buildGoogleAuthUrl(clientId: string, redirectUri: string, state: string) -> string`
  - `web/src/hooks.server.ts`: allows `/login` and `/auth/*` publicly; returns `401` for unauthenticated `/api/*` requests and redirects page requests to `/login`.
  - `web/src/lib/server/db.ts`: server-only `getSql()` using `@neondatabase/serverless` (reading `$env/dynamic/private`).

- [ ] **Step 1: Scaffold `web/` with SvelteKit + `@sveltejs/adapter-vercel` + `@neondatabase/serverless` + `vitest` and write failing auth tests in `web/src/lib/server/auth.test.ts`**

Test cases:
- Valid signed cookie for `ALLOWED_EMAIL` verifies and returns `{ email }`.
- Tampered signature, expired cookie, missing cookie, or wrong email returns `null`.
- `isEmailAllowed("Owner@Example.com", "owner@example.com")` is `true`; `"other@example.com"` is `false`.

- [ ] **Step 2: Run vitest to verify it fails**

Run: `npm --prefix web test -- --run`
Expected: FAIL (`auth.ts` missing).

- [ ] **Step 3: Implement `auth.ts`, `db.ts`, `hooks.server.ts`, and auth routes**

Key details:
- Use Web Crypto / Node `crypto` HMAC-SHA256 + `timingSafeEqual` (zero heavy auth framework dependency).
- OAuth callback validates `state` cookie (CSRF protection), exchanges `code` with Google's token endpoint, verifies `id_token` / `userinfo` email (`email_verified === true`), rejects non-allowlisted email with `403`, sets `HttpOnly; SameSite=Lax; Secure` (in prod) cookie.
- All DB access lives under `src/lib/server/` so SvelteKit guarantees `DATABASE_URL` can never enter client bundles.

- [ ] **Step 4: Run vitest and verify check/build**

Run: `npm --prefix web test -- --run && npm --prefix web run check`
Expected: PASS, 0 TypeScript/Svelte errors.

- [ ] **Step 5: Commit**

```bash
git add web/
git commit -m "feat: scaffold SvelteKit app on Vercel with Neon client and Google OAuth"
```

---

### Task 9: Core Scouting Views & Card Detail / Triage API

**Files:**
- Create: `web/src/lib/config/statuses.ts`
- Create: `web/src/lib/server/queries.ts`
- Create: `web/src/routes/api/cards/+server.ts`
- Create: `web/src/routes/api/triage/+server.ts`
- Create: `web/src/routes/api/progress/+server.ts`
- Create: `web/src/lib/components/NavBar.svelte`
- Create: `web/src/lib/components/StatusButtons.svelte`
- Create: `web/src/lib/components/CardTile.svelte`
- Create: `web/src/lib/components/CardDetailDrawer.svelte`
- Create: `web/src/routes/+layout.svelte`
- Create: `web/src/routes/+page.server.ts` & `+page.svelte` (Draft Watchlist)
- Create: `web/src/routes/upgrades/+page.server.ts` & `+page.svelte` (Upgrades / Online Order)
- Create: `web/src/routes/progress/+page.server.ts` & `+page.svelte` (Backfill & Runs)
- Test: `web/src/lib/server/queries.test.ts`

**Interfaces:**
- Consumes: `web/src/lib/server/db.ts`, `scripts/schema.sql`.
- Produces:
  - `STATUSES` in `statuses.ts`: `["new", "watch", "ordered", "dismissed"]` (single editable list + labels/colors; UI never hardcodes status enums).
  - `GET /api/cards` query params: `view=fnm|upgrades`, `set`, `month`, `deck`, `bucket`, `role`, `pivot`, `minScore`, `includeDismissed`.
    - `view=fnm` joins selected draft-set membership, shows provisional spoilers when eligible, and defaults to `score >= 5` OR `((bucket = 'Sleeper' OR pivot = true) AND score >= 4)`. Browsing never triggers a run.
    - `view=upgrades` uses first-printing set/month for filtering, requires released and currently legal cards, and defaults to `score >= 7`.
    - Both views use current gameplay revisions. Hide currently ineligible pairs (including cards newly present in the live mainboard/command zone), and mark still-eligible scores with older context as stale. Hide `dismissed` by default; `needs_review=true` overrides default score and dismissal filtering in the main view, not eligibility, release requirements, or selected set/deck.
  - `POST /api/triage` JSON body: `{ deck_id, oracle_id, status, oracle_hash }` — conditionally upserts against the current gameplay revision, clears `needs_review`, and records `last_seen_oracle_hash`. Return `409` for a stale revision without changing review state.
  - `GET /api/progress`: returns counts and `% complete` by first-printing month and set, plus latest runs. Denominator: tracked first-printing cards × active decks within scope. Numerator: pairs with a valid filter rejection or still-reusable evaluation. An empty scope is not reported as 100% complete.

- [ ] **Step 1: Write failing tests in `web/src/lib/server/queries.test.ts`**

Test lens filter builder:
- `fnm` default includes `score=5`, includes `Sleeper` with `score=4`, includes `pivot=true` with `score=4`, excludes `Skip` with `score=4`.
- Default Upgrades excludes provisional and ineligible cards even with a high score. A low-scoring dismissed card with a current `needs_review` flag resurfaces with `"Text updated"` in the matching set/deck but cannot bypass eligibility or release requirements.
- A newly added mainboard card disappears without deleting triage; a still-eligible card evaluated against an older snapshot stays visible with a stale-context indicator.
- Posting triage from a stale revision returns `409` without clearing `needs_review`; posting against the current revision clears it.

- [ ] **Step 2: Run vitest to verify it fails**

Run: `npm --prefix web test -- --run`
Expected: FAIL.

- [ ] **Step 3: Implement `statuses.ts`, `queries.ts`, API routes, components, and the three mobile-first views**

Key details:
- Mobile-first layout: sticky bottom or compact top `NavBar` (`Draft Watchlist`, `Upgrades`, `Progress`, `Sync`), card image from Scryfall `image_url`, visible `bucket`/`score`/`role`/`provisional`/`Text updated` badges, `chaff_check` bear case readable at a glance, one-tap status buttons.
- `CardDetailDrawer` shows all card faces (full Oracle text), `chaff_check`, `role`, `replaces`, Scryfall link, and triage controls across every deck that flagged that card.
- Do **not** include any V2 trigger button yet (leave clean comment/route placeholder note only if needed).

- [ ] **Step 4: Run vitest, type check, and production build**

Run: `npm --prefix web test -- --run && npm --prefix web run check && npm --prefix web run build`
Expected: PASS, clean Vercel build.

- [ ] **Step 5: Commit**

```bash
git add web/
git commit -m "feat: add Draft Watchlist, Upgrades, Progress views, detail drawer, and triage API"
```

---

### Task 10: Deck Sync UI (Paste/Upload + Diff + Optional GitHub Commit) & Setup Guide

**Files:**
- Create: `web/src/lib/server/moxfield.ts`
- Create: `web/src/lib/server/github.ts`
- Create: `web/src/routes/api/decks/[id]/preview/+server.ts`
- Create: `web/src/routes/api/decks/[id]/import/+server.ts`
- Create: `web/src/routes/sync/+page.server.ts` & `+page.svelte`
- Create: `README.md`
- Test: `web/src/lib/server/moxfield.test.ts`

**Interfaces:**
- Consumes: `web/src/lib/server/db.ts`, `web/src/lib/server/auth.ts`, env `GITHUB_SNAPSHOT_TOKEN` (optional).
- Produces:
  - `web/src/lib/server/moxfield.ts`: parser and diff matching the Python contract, including board-qualified entries, row errors, and absent vs. explicitly edited roles.
  - `web/src/lib/server/github.ts`: optionally mirror the saved list **and roles** in one GitHub commit in a format that can also seed a fresh deck. Do not mirror the raw upload when it differs from what was saved.
  - `POST /api/decks/[id]/preview`: parses pasted text or uploaded CSV, returns the full diff, card count, row errors, and the deck revision being compared, without modifying DB.
  - `POST /api/decks/[id]/import`: recompute and validate the reviewed replacement against the current deck revision, require explicit partial confirmation if there were row errors, then save list and roles transactionally. Report the live save and mirror result separately (`not_requested`, `committed`, or `failed`); a requested mirror failure is visible and does not undo the DB save.
  - `README.md`: concise end-to-end setup guide covering: (1) free Google AI Studio `GEMINI_API_KEY` creation, (2) Neon Postgres provisioning & `schema.sql`, (3) Google OAuth client + `ALLOWED_EMAIL`, (4) Vercel deployment & env vars, (5) GitHub Actions secrets, (6) seeding the first-wave decks & running `scout.py` / `import_deck.py`.

- [ ] **Step 1: Write failing tests in `web/src/lib/server/moxfield.test.ts`**

Test cases:
- Run the shared Python/TypeScript fixtures for tags, board membership, DFC names, tagless role preservation, row errors, and exact diffs.
- Verify zero-card parses never save, mixed input only saves after explicit confirmation, stale previews require a new diff, and a requested mirror failure leaves the live save intact and reports the failure.

- [ ] **Step 2: Run vitest to verify it fails**

Run: `npm --prefix web test -- --run`
Expected: FAIL.

- [ ] **Step 3: Implement `moxfield.ts`, `github.ts`, preview/import endpoints, `/sync` page, and `README.md`**

Key details:
- `/sync` lets the user select a deck, paste Moxfield text or drop a CSV file, click **Preview Diff** to inspect `+Added`, `-Cut`, and `~Role Changes`, inline-edit card role tags before saving, and toggle "Also commit snapshot to GitHub" (shown when `GITHUB_SNAPSHOT_TOKEN` is configured).
- Reject zero-card parses and unconfirmed partial replacements with HTTP `400`; return `409` if the deck changed since preview. Show all row errors and the exact cuts before allowing partial replacement.
- Commit Neon first in a transaction; mirror only the committed data, and keep the live save successful if GitHub rejects the mirror.

- [ ] **Step 4: Run full verification across Python & SvelteKit**

Run: `pytest tests/ -v && npm --prefix web test -- --run && npm --prefix web run check && npm --prefix web run build`
Expected: PASS across both Python and web suites, clean build.

- [ ] **Step 5: Commit**

```bash
git add web/ README.md
git commit -m "feat: add Deck Sync UI with Moxfield diff, optional GitHub commit, and setup README"
```

---

## Live Pilot Gate

Before onboarding the remaining first-wave decks, use one real Commander deck, one real draft set, and one real Moxfield export:

- [ ] Run the Postgres integration suite against a test database and pass the full Python and web verification commands.
- [ ] Run Scout with a small cap. Confirm it finds an eligible card, the Draft Watchlist uses the selected set's membership, and a second run resumes without repeating committed work. Check Backfill counts distinguish scored pairs from valid filter rejections without counting reprint membership twice.
- [ ] In the authenticated web UI, triage a card and reload to verify the choice persists. Verify unauthenticated page/API access is denied.
- [ ] Import a revised export after reviewing the diff. Confirm the next run uses the Neon list and the web no longer recommends a card added to the mainboard. Verify retained roles and the outcome of any requested git mirror.
- [ ] Record the pilot result before onboarding the remaining Arcades, Killian, Shelob, and Toph decks that were not used for the pilot.
