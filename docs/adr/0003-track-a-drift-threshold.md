# Track A drift threshold T = 0.25

Resolves the open question recorded in [ADR 0001](0001-per-metric-signal-gate.md): *"T must be set before the probe run; its value is a recorded conversion-time open question."* This ADR pre-commits that value, on 2026-06-14, **before** the gate is read — so the eventual read cannot be rationalized after seeing the data.

## Decision

The Track A (Rework/churn) Signal gate uses an absolute drift-rate threshold:

> **T = 0.25**

**Metric.** The cross-plan aggregate drift rate `|drifted| / |attempted|`, derived at read time by `ce-drift-report` from the committed events in `docs/drift-events/` (produced by the `ce-verify-work` probe). `attempted` counts only `done` + `drifted` units; `remaining` and `unverifiable` are excluded from the denominator (the rate measures rework, not plan progress). Per ADR 0001 the number is never stored — it is recomputed on each read.

**Decision rule (single absolute read, not a trend).**
- aggregate drift **≥ 0.25** → **continue Track A**: authorize the A1+ conversions in marginal-over-baseline order — `ce-plan` deepening sub-step → `ce-resolve-pr-feedback` → `ce-optimize` → `ce-simplify-code`.
- aggregate drift **< 0.25** → **halt Track A** and reallocate to the (explicitly qualitative) Learnings-reuse (Track B) and Loop-adoption (Track C) tracks.

**Read protocol — minimum-sample floor.** The read is taken **once at least 5 plans** have accumulated drift events (today: 1). Below the floor — or when `ce-drift-report` returns `no_drift_data`, or when the aggregate is dominated by `low_confidence` / `degraded` events — the gate is **not yet readable**: A1+ stays blocked and drift events keep accruing as `ce-verify-work` runs on future plans. The floor is a sample-sufficiency requirement for a *single* read, **not** a trend-over-N-runs read (which ADR 0001 rejected for reintroducing the march) — the decision rule is still one threshold comparison, taken once the sample is trustworthy.

## Considered Options (rejected)

- **T = 0.20** — authorizes Track A when only 1-in-5 attempted units drift. Too close to the "march on asserted pain" ADR 0001 exists to prevent: modest drift would green-light a four-conversion track.
- **T = 0.33** — reserves the track for clearly-high rework (1-in-3). Defensible, but stricter than the evidence calls for; risks halting on genuinely-actionable rework in the 0.25–0.33 band.
- **Read on the current n = 1 event** — a single plan's drift rate is noise; an absolute-threshold read off it would be a coin flip dressed as a gate.
- **Trend-over-N-runs first read** — already rejected by ADR 0001 (reintroduces convert-while-waiting or freezes the queue). The floor here is a sample minimum, not a slope.

## Consequences

- **A1+ is blocked until the floor is met.** With 1 drift event today, the gate is not yet readable; this is the correct state, not a stall — the qualitative tracks (B/C) remain available and ungated in the meantime (e.g. C1 `ce-ideate` evaluate sub-step).
- **T is now hindsight-proof.** Committed before the read, so authorizing or halting Track A later is a mechanical comparison, not a judgment made while staring at the number.
- **The map's "next action" advances.** [§8 of the opportunity map](../dynamic-workflows-opportunity-map.md) listed "pre-commit `T`" as the pending Track A step; that step is now done. The remaining Track A action is purely mechanical: accumulate ≥5 plans' drift events, then read `ce-drift-report` once and apply the rule above.
- **Reallocation target is qualitative work.** Per ADR 0001, a `< T` halt reallocates to admittedly-qualitative tracks — this is reasoned sequencing, not a measured optimum for B/C.
