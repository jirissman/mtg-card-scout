# MTG Card Scout

MTG Card Scout finds Magic cards worth considering for the owner's Commander decks.

## Language

### Releases and views

**First Printing**:
The first paper release of a card. Later appearances are **Reprints** and do not count as new cards in **Backfill**.

**Reprint**:
A later paper appearance of a card. Its **Draft-Set Membership** can make it relevant to that set's **Draft Watchlist** without changing its original release attribution.

**Draft-Set Membership**:
A card's appearance as a playable printing in a draft set, whether or not that set contains its **First Printing**.

**Draft Watchlist**:
Cards worth looking for at a draft of the selected set, including reprints and evaluations of unreleased cards.

**Upgrades**:
Released, currently legal cards worth considering for purchase or a deck change. The view applies a higher bar for deck fit than the **Draft Watchlist**.
_Avoid_: Online Order view, Full Set view

**Backfill**:
Scouting **First Printing** and active-deck pairs from the release history, newest first. Progress is the share of tracked pairs with either a reusable **Evaluation** or a still-valid reason they were ruled out.

### Evaluation and triage

**Gameplay Revision**:
A version of a card's gameplay characteristics across all its faces. Changes to legality, release status, or printing alone do not create a new revision.

**Eligibility**:
Whether a card can be considered for a particular deck based on its format, color identity, decklist, and deck-specific exclusions.

**Evaluation**:
A deck-specific assessment of a card's fit for a **Gameplay Revision**. It includes a score, **Verdict**, **Bear Case**, and any suggested role, replacement, or strategy pivot. One evaluation can inform both views.

**Verdict**:
The Scout's judgement of a card for one deck: Staple, Sleeper, or Skip. A **Verdict** is a recommendation; **Triage** is the owner's decision.
_Avoid_: bucket, fit category, category, tag

**Bear Case**:
The argument against including a card in a deck, given before the **Verdict**. It applies to cards that may be powerful but are not right for the deck, such as a poor fit for its curve, its **Roles**, or its **Flex Slots**.

**Chaff Check**:
A screen that weeds out draft chaff: cards that clearly fall short of a deck's power level. A **Chaff Check** asks whether a card is strong enough; a **Bear Case** asks whether a strong-enough card belongs.

**Evaluation Labels**:
Provisional means the card is unreleased; unverified means no reliable decklist was available; stale means the deck context has changed; Text updated means a previously triaged card has a new gameplay revision. A legality-only change does not count as Text updated.

**Triage**:
The owner's decision about a card for one deck: new (not yet triaged), watch, ordered, or dismissed. Triage is separate from the card's **Evaluation** and is retained when gameplay or eligibility changes.

### Deck context and imports

**Decklist**:
The cards and their assigned roles used for scouting. A **Seed Decklist** is the starting list; after import, the **Live Decklist** is authoritative. For Commander, only commanders and mainboard cards count as already owned, while sideboard and maybeboard entries can still be retained. An optional git copy is a mirror, not a second source of truth.

**Role**:
The job a card fills or would fill in a deck, such as ramp, removal, or a synergy piece.

**Flex Slot**:
A place in the deck open to replacing an existing card or experimenting with a different **Role**. A **Role** says what a card does; a **Flex Slot** says where the deck has room for a change.

**Deck Rubric**:
A deck's scouting criteria: its game plan, constraints, synergy triggers, and expected roles.

**Pivot**:
A planned change in deck strategy. A card marked as a pivot pick specifically supports the proposed direction.

**Deck Sync**:
The flow for previewing a Moxfield export against the current deck and saving the reviewed cards and roles as the **Live Decklist**.
