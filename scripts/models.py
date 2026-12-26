from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

Color = Literal["W", "U", "B", "R", "G"]


class DeckCard(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1)
    quantity: int = Field(default=1, ge=1)
    board: Literal["commander", "mainboard", "sideboard", "maybeboard"] = "mainboard"
    roles: list[str] = Field(default_factory=list)


class DeckConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1)
    name: str = Field(min_length=1)
    color_identity: set[Color]
    rubric: str = Field(min_length=1)
    seed: list[DeckCard] | None = None


class CardFace(BaseModel):
    name: str
    type_line: str = ""
    mana_cost: str = ""
    oracle_text: str = ""
    power: str | None = None
    toughness: str | None = None
    loyalty: str | None = None
    defense: str | None = None
    colors: list[Color] = Field(default_factory=list)
    color_indicator: list[Color] = Field(default_factory=list)
    cmc: float | None = None


class Card(CardFace):
    oracle_id: UUID
    games: list[str]
    layout: str
    cmc: float
    color_identity: set[Color]
    legalities: dict[str, str]
    keywords: list[str] = Field(default_factory=list)
    card_faces: list[CardFace] | None = None

    def gameplay(self) -> dict[str, Any]:
        faces = self.card_faces or [self]
        return {
            "name": self.name,
            "layout": self.layout,
            "mana_value": self.cmc,
            "color_identity": sorted(self.color_identity),
            "keywords": sorted(self.keywords),
            "faces": [
                {
                    **face.model_dump(include=set(CardFace.model_fields)),
                    "colors": sorted(face.colors),
                    "color_indicator": sorted(face.color_indicator),
                }
                for face in faces
            ],
        }


class CardEval(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)

    chaff_check: str = Field(min_length=1)
    bucket: Literal["Staple", "Sleeper", "Skip"]
    pivot: bool
    score: int = Field(ge=1, le=10)
    role: str | None
    replaces: str | None
    summary: str = Field(min_length=1)
