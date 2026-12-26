## Agent skills

### Issue tracker

For publishing specs or working tickets in GitHub Issues, read [Issue tracker](docs/agents/issue-tracker.md).

### Triage labels

For applying or interpreting triage labels, read [Triage labels](docs/agents/triage-labels.md).

### Domain docs

For domain terminology or design decisions, read [Domain docs](docs/agents/domain.md).

### Verifying changes

Before committing or handing off, run every check in [Verify](README.md#verify-without-live-google-or-gemini-credentials). Point `TEST_DATABASE_URL` at a disposable UTF-8 Postgres first: without it the Python database tests skip and still report green.
