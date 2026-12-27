# Coding standards

Judgement calls for review. Anything mechanical belongs in a lint rule or check instead.

## Untrusted input

- Validate data from outside the app (cookies, request bodies, query strings, model output, third-party APIs) with a schema at the point it enters: Zod in `web/`, Pydantic in `scripts/`. The schema is the single description of the shape, and the type comes from it.
- Reach for a maintained, dependency-free library before hand-rolling parsing or validation. Hand-rolled code needs a reason the library cannot meet.

## Plans and specs

- Describe outcomes and interfaces, not framework file layout or config file names. The framework's current conventions decide those, so a plan that names them goes stale on the next upgrade.
