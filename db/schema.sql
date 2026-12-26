CREATE TABLE IF NOT EXISTS evaluations (
    deck_id text NOT NULL,
    deck_name text NOT NULL,
    card_id text NOT NULL,
    card_name text NOT NULL,
    gameplay_revision text NOT NULL,
    rubric_hash text NOT NULL,
    snapshot_hash text,
    provider text NOT NULL,
    model text NOT NULL,
    chaff_check text NOT NULL,
    bucket text NOT NULL CHECK (bucket IN ('Staple', 'Sleeper', 'Skip')),
    pivot boolean NOT NULL,
    score integer NOT NULL CHECK (score BETWEEN 1 AND 10),
    role text,
    replaces text,
    summary text NOT NULL,
    unverified boolean NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    -- Refreshed whenever Scout reuses this revision, so the latest confirmation marks the current one.
    confirmed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (deck_id, card_id, gameplay_revision)
);
