# Issue tracker: GitHub

Publish specs and tickets as issues in `jirissman/mtg-card-scout`. Use `gh` 2.94+ with `--repo jirissman/mtg-card-scout` to pin the target.

- Publish with `gh issue create`. Read tickets and comments with `gh issue view <number> --json number,title,body,labels,comments`. Find tickets by state or label with `gh issue list`.
- Link child tickets with `gh issue create --parent <parent>` or `gh issue edit <parent> --add-sub-issue <child>`. Parentage groups work; it does not block work.
- Set native blockers with `gh issue create --blocked-by <n>,<n>` or `gh issue edit <child> --add-blocked-by <blocker>`. A ticket is unblocked when every blocker is closed.
- Change labels with `gh issue edit --add-label` or `--remove-label`. Post the resolution with `gh issue comment` before closing with `gh issue close`.

## Pull requests as a triage surface

**PRs as a request surface: no.**

If enabled later, use `gh pr view`, `gh pr diff`, `gh pr edit`, and `gh pr comment` for PRs.

## Wayfinding

Use a `wayfinder:map` issue and link decision tickets as sub-issues. Label each decision by type (`wayfinder:research`, `wayfinder:prototype`, `wayfinder:grilling`, or `wayfinder:task`). Claim an open, unassigned child with no open blockers using `gh issue edit <number> --add-assignee @me`. When resolving it, post the answer, close the child, then link the decision under `Decisions so far` on the map.
