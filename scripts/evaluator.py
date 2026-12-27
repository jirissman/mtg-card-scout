from typing import Protocol

from google import genai
from google.genai import types

from scripts.models import CardEval


class EvaluationProvider(Protocol):
    name: str
    model: str

    def evaluate(self, prompt: str) -> str: ...


class GeminiAdapter:
    name = "gemini"

    def __init__(self, client: genai.Client, model: str):
        self.client = client
        self.model = model

    def evaluate(self, prompt: str) -> str:
        schema = CardEval.model_json_schema()
        schema["propertyOrdering"] = list(CardEval.model_fields)
        response = self.client.models.generate_content(
            model=self.model,
            contents=prompt,
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                response_json_schema=schema,
            ),
        )
        if not response.text:
            raise RuntimeError("Gemini returned no Evaluation JSON")
        return response.text
