import json
import os
import threading
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any
from uuid import uuid4

import httpx
import psycopg
import pytest
from google import genai
from google.genai import types
from psycopg import sql
from pydantic import ValidationError

from scripts.evaluator import EvaluationProvider, GeminiAdapter
from scripts.models import Card, DeckConfig
from scripts.scout import run_scout


@pytest.fixture
def database() -> Iterator[psycopg.Connection]:
    url = os.getenv("TEST_DATABASE_URL")
    if not url:
        message = "Set TEST_DATABASE_URL to run Scout against Postgres (npm --prefix web run db:test-server)"
        if os.getenv("REQUIRE_DB"):
            pytest.fail(message)
        pytest.skip(message)
    schema = sql.Identifier(f"scout_test_{uuid4().hex}")
    with psycopg.connect(url, autocommit=True) as conn:
        conn.execute(sql.SQL("CREATE SCHEMA {}").format(schema))
        try:
            conn.execute(sql.SQL("SET search_path TO {}").format(schema))
            conn.execute(Path("db/schema.sql").read_text())
            yield conn
        finally:
            conn.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(schema))


def scout(
    conn: psycopg.Connection, deck: dict[str, Any], card: dict[str, Any], provider: EvaluationProvider,
) -> str:
    return run_scout(conn, DeckConfig.model_validate(deck), Card.model_validate(card), provider)


class ControlledProvider:
    name = "controlled"
    model = "test-model"

    def __init__(self, score: int = 8) -> None:
        self.prompts: list[str] = []
        self.score = score

    def evaluate(self, prompt: str) -> str:
        self.prompts.append(prompt)
        return json.dumps({
            "bear_case": "Does little when drawn late.",
            "verdict": "Sleeper",
            "pivot": False,
            "score": self.score,
            "role": "Protection",
            "replaces": None,
            "summary": "Supports a board of defenders.",
        })


DECK: dict[str, Any] = {
    "id": "wall-deck",
    "name": "Wall Deck",
    "color_identity": ["W", "U"],
    "rubric": "Favor cheap defenders.",
    "seed": [{"name": "Existing Wall", "roles": ["Card Draw"]}],
}
CARD: dict[str, Any] = {
    "oracle_id": "f0f445d0-38ff-44cb-96c2-e081d53b02f7",
    "name": "Test Wall",
    "games": ["paper"],
    "layout": "normal",
    "cmc": 2,
    "color_identity": ["W"],
    "legalities": {"commander": "legal"},
    "type_line": "Creature - Wall",
    "oracle_text": "Defender",
    "power": "0",
    "toughness": "5",
}


def test_scout_saves_and_reuses_evaluation_across_printings(database: psycopg.Connection) -> None:
    provider = ControlledProvider()
    assert scout(database, DECK, CARD, provider) == "saved"
    assert scout(database, DECK, {**CARD, "set": "new"}, provider) == "reused"
    assert len(provider.prompts) == 1
    assert all(text in provider.prompts[0] for text in (
        "Favor cheap defenders.", "Existing Wall", "Card Draw", "Defender",
    ))
    assert database.execute("""
        SELECT deck_id, card_name, verdict, score, bear_case, unverified,
               provider, model, rubric_hash IS NOT NULL, snapshot_hash IS NOT NULL
        FROM evaluations
    """).fetchall() == [
        ("wall-deck", "Test Wall", "Sleeper", 8, "Does little when drawn late.",
         False, "controlled", "test-model", True, True),
    ]


def test_scout_marks_missing_decklist_unverified_and_validates_before_saving(database: psycopg.Connection) -> None:
    deck = {key: value for key, value in DECK.items() if key != "seed"}
    with pytest.raises(ValidationError, match="score"):
        scout(database, deck, CARD, ControlledProvider(score=11))
    assert scout(database, deck, CARD, ControlledProvider()) == "saved"
    assert database.execute("SELECT unverified, snapshot_hash FROM evaluations").fetchall() == [
        (True, None),
    ]


def test_scout_saves_a_distinct_evaluation_for_a_changed_back_face(database: psycopg.Connection) -> None:
    provider = ControlledProvider()
    card: dict[str, Any] = {
        **CARD,
        "layout": "transform",
        "name": "Test Wall // Test Ruins",
        "card_faces": [
            {"name": "Test Wall", "oracle_text": "Defender"},
            {"name": "Test Ruins", "oracle_text": "Draw a card."},
        ],
    }
    revised = {
        **card,
        "card_faces": [card["card_faces"][0], {"name": "Test Ruins", "oracle_text": "Draw two cards."}],
    }
    assert scout(database, DECK, card, provider) == "saved"
    assert scout(database, DECK, revised, provider) == "saved"
    assert "Draw two cards." in provider.prompts[-1]
    assert database.execute("SELECT count(DISTINCT gameplay_revision) FROM evaluations").fetchone() == (2,)


def test_scout_does_not_submit_an_ineligible_card_even_with_a_saved_score(database: psycopg.Connection) -> None:
    provider = ControlledProvider()
    assert scout(database, DECK, CARD, provider) == "saved"
    with pytest.raises(ValueError, match="legal in Commander"):
        scout(database, DECK, {**CARD, "legalities": {"commander": "banned"}}, provider)
    assert len(provider.prompts) == 1


def test_scout_accepts_structured_output_from_the_gemini_adapter(database: psycopg.Connection) -> None:
    def respond(request: httpx.Request) -> httpx.Response:
        config = json.loads(request.content)["generationConfig"]
        assert config["responseMimeType"] == "application/json"
        schema = config["responseJsonSchema"]
        assert schema["propertyOrdering"][0] == "bear_case"
        assert schema["properties"]["score"]["maximum"] == 10
        return httpx.Response(200, json={"candidates": [{"content": {
            "role": "model", "parts": [{"text": ControlledProvider().evaluate("")}],
        }}]})

    options = types.HttpOptions(client_args={"transport": httpx.MockTransport(respond)})
    with genai.Client(api_key="test-only", vertexai=False, http_options=options) as client:
        assert scout(database, DECK, CARD, GeminiAdapter(client, "test-model")) == "saved"
    assert database.execute("SELECT provider, score FROM evaluations").fetchall() == [("gemini", 8)]


def test_scout_confirms_a_reused_revision_as_current_after_a_text_revert(database: psycopg.Connection) -> None:
    provider = ControlledProvider()
    revised = {**CARD, "oracle_text": "Defender, vigilance"}
    assert scout(database, DECK, CARD, provider) == "saved"
    assert scout(database, DECK, revised, provider) == "saved"
    assert scout(database, DECK, CARD, provider) == "reused"
    assert len(provider.prompts) == 2
    current = database.execute("""
        SELECT gameplay_revision FROM evaluations
        ORDER BY confirmed_at DESC, created_at DESC LIMIT 1
    """).fetchone()
    first = database.execute(
        "SELECT gameplay_revision FROM evaluations ORDER BY created_at LIMIT 1"
    ).fetchone()
    assert current == first


def test_overlapping_runs_submit_one_provider_call(database: psycopg.Connection) -> None:
    row = database.execute("SHOW search_path").fetchone()
    assert row
    search_path = row[0]
    entered = threading.Event()
    release = threading.Event()

    class SlowProvider(ControlledProvider):
        def evaluate(self, prompt: str) -> str:
            entered.set()
            assert release.wait(5)
            return super().evaluate(prompt)

    provider = SlowProvider()
    results: list[str] = []

    def run() -> None:
        with psycopg.connect(os.environ["TEST_DATABASE_URL"], options=f"-c search_path={search_path}") as conn:
            results.append(scout(conn, DECK, CARD, provider))

    threads = [threading.Thread(target=run) for _ in range(2)]
    threads[0].start()
    assert entered.wait(5)
    threads[1].start()
    time.sleep(0.5)  # let the second run reach the lock (or, unguarded, the provider)
    release.set()
    for thread in threads:
        thread.join(10)
    assert sorted(results) == ["reused", "saved"]
    assert len(provider.prompts) == 1
