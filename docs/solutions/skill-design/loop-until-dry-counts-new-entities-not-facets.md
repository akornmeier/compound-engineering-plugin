---
title: "Loop-until-dry termination must count newly-discovered entities, not any output"
date: 2026-06-14
category: skill-design
module: compound-engineering / ce-compound-refresh
problem_type: design_pattern
component: tooling
severity: medium
applies_when:
  - "Designing a loop-until-dry / loop-until-quiescent discovery loop that stops after K consecutive empty rounds"
  - "A thorough generator can keep emitting additional detail about findings it has already surfaced"
  - "Hitting the iteration cap marks the run degraded rather than complete"
tags:
  - loop-until-dry
  - termination
  - convergence
  - quiescence
  - fan-out
  - skill-design
  - workflow
---

# Loop-until-dry termination must count newly-discovered entities, not any output

## Context

`ce-compound-refresh`'s corpus-audit workflow runs a cross-doc contradiction pass as a loop-until-dry loop: each round dispatches one agent per cluster, and the loop stops once `CONTRADICTION_K` (2) consecutive rounds find "nothing new," with a hard `CONTRADICTION_CAP` (5) iteration ceiling. Hitting the cap marks the run `degraded`.

The naive predicate is "a round is dry when it produces no output." That breaks against a thorough classifier: once a contradicting doc-**pair** is known, a careful agent keeps surfacing *additional facets* (new dimensions of the same conflict) round after round. Under the naive predicate every such round looks non-dry, the quiescence counter never advances, the loop runs to its cap every time, and the run is always marked `degraded` — even though discovery actually converged after the first round.

## Guidance

Define "dry" by **new-entity discovery**, not by any output. In the corpus-audit loop, `found_new` counts only a newly-discovered contradicting doc-*pair*; a round that only adds facets of an already-seen pair is treated as **dry** (discovery has converged for that pair). All facets are still collected for the report — only the *termination predicate* ignores them.

The termination decision table that results:

| round outcome | `dry_count` update | action | status |
|---|---|---|---|
| `round_failed` | `dry_count := 0` | continue (done at cap) | degraded |
| `found_new` contradiction | `dry_count := 0` | continue (done at cap) | degraded |
| clean round, `dry_count >= CONTRADICTION_K` | `dry_count += 1` | done | complete |
| clean round, `rounds >= CONTRADICTION_CAP` | `dry_count += 1` | done | degraded |
| clean round, otherwise | `dry_count += 1` | continue | continue |

Two adjacent rules keep the predicate honest:

- A **failed** round never counts as dry — it resets `dry_count` to 0, so a flaky agent cannot fake quiescence.
- A capped-out pass is `degraded`, never silently read as "no contradictions."

## Why This Matters

The unit of convergence is the *entity being discovered*, not the *volume of text produced*. A loop-until-dry loop that conflates the two punishes its most thorough workers: the better an agent is at elaborating a known finding, the longer it keeps the loop from terminating. The visible symptom is a discovery loop that always runs to its iteration cap and always reports `degraded`, which trains readers to ignore the `degraded` flag — defeating the point of having a quiescence signal at all. Picking the right "what counts as new" predicate is what makes the termination signal trustworthy.

## When to Apply

- Any loop-until-dry / loop-until-quiescent loop where "keep going until K rounds find nothing new" is the stopping rule and a worker can legitimately keep producing detail about already-found items.
- Multi-round fan-out discovery (bug hunts, contradiction sweeps, edge-case enumeration) where the same underlying finding can be re-described from several angles.
- Any convergence counter that feeds a complete-vs-degraded status: be explicit that the counter advances on *no new entity*, and that a failed round resets it.

## Examples

Define the identity of a "finding" at the entity level, then compute `found_new` against the set of entities already seen — not against this round's raw output:

```
seen = set of contradicting doc-pairs found so far
round_pairs = pairs surfaced this round

found_new = any(pair not in seen for pair in round_pairs)   # new ENTITY?
# facets/dimensions of an already-seen pair do NOT set found_new,
# but are still appended to the report.

if round_failed:      dry_count = 0          # never counts as dry
elif found_new:       dry_count = 0; seen |= round_pairs
else:                 dry_count += 1          # converged for now
```

## Related

- [dynamic-workflow-conversion-live-boundary.md](dynamic-workflow-conversion-live-boundary.md) — the same corpus-audit workflow; its live-smoke gate is where a never-quiescent loop would surface
- Source: `plugins/compound-engineering/skills/ce-compound-refresh/SKILL.md` (Workflow-acceleration contradiction-termination decision table) and `workflows/classify-rollup.js` (`CONTRADICTION_K` / `CONTRADICTION_CAP`), PR #29
