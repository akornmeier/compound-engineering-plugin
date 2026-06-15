---
title: Comprehensive rebuild made safe by a no-silent-removal diff
date: 2026-06-14
category: architecture-patterns
module: compound-engineering / ce-compound-refresh
problem_type: architecture_pattern
component: tooling
severity: medium
applies_when:
  - Converting a fan-out-heavy generative step into a dynamic workflow that rebuilds an artifact from scratch
  - The regenerated artifact is also human-curated or directly editable (a glossary, catalog, index, or generated doc with manual sections)
  - High recall is wanted for completeness but the model-mediated draft is noisy or verbose
tags: [dynamic-workflow, fan-out, completeness-critic, no-silent-removal, rebuild-safety, diff-before-write, ce-compound-refresh, per-shade-validation]
---

# Comprehensive rebuild made safe by a no-silent-removal diff

## Context

Artifacts that grow by accretion — a glossary seeded per-learning, a catalog appended per-feature — develop a completeness gap: the stable-central items no incremental trigger ever surfaced never get added. Closing that gap needs a *comprehensive rebuild* that regenerates the artifact from its sources, not another incremental edit.

But a rebuild that regenerates from scratch threatens any hand-curated content the artifact also holds. The C0 work (`ce-compound-refresh`'s `CONCEPTS.md` rebuild, PR #34) converts that rebuild into a dynamic workflow: one extractor per repo subsystem (high recall) plus an LLM completeness-critic. The live smoke gate (N=3 real Workflow trials) made the tension concrete — the fan-out produced 70-90 terms against a ~30-term incrementally-accreted file (2-3x, comprehensive but verbose), with 25-33 candidates rejected for glossary-discipline violations. The model-mediated long tail varied run to run.

The question this pattern answers: how do you write a high-recall, model-mediated rebuild over an artifact humans curate, without ever silently dropping their content?

## Guidance

**Don't trust the rebuilt body — diff it, then reconcile before writing.** The deterministic core classifies every entry of the rebuilt artifact against the current one as `added` / `changed` / `removed`. The orchestrator never writes the raw rebuilt body when `removed` is non-empty; it reconciles first:

- **Headless:** re-inject every removed curated entry into the body before writing (the conservative default — never drop curated content without a human), and report the removals/changes as recommendations.
- **Interactive:** confirm each removal/change; re-inject what the user keeps, drop only confirmed removals.

The write target is the *reconciled* body, never the raw rebuild. The raw body already excludes `removed` entries, so writing it verbatim **is** the silent deletion.

**The diff is what makes high recall safe — so lean into recall.** Because every removal and change surfaces for human review, the fan-out can be maximally high-recall (surface everything plausible) without risk: long-tail variance never silently loses curated content. The instinct to make extraction *more conservative* to tame a noisy draft is backwards — it trades the completeness that is the whole point of a rebuild for a safety the diff already provides. A high-recall draft plus a no-silent-removal diff beats a cautious low-recall extraction that might still miss something *and* still silently drop a curated entry.

**Keep determinism in the module, judgment in the critic, and fail closed.** Synthesis (union, cluster, order, validate, diff) is deterministic and unit-tested; the completeness-critic is the only LLM-judgment layer. A swallowed critic error yields a `degraded` status, never a silently-complete map.

**Emit a coverage schema the orchestrator and the gate can assert on:** `{ status, subsystems_with_terms, critic_additions, rejected, diff: { added, changed, removed } }`. This is what lets a live smoke gate prove there was no silent empty run, that the critic fired, and that every removal was surfaced — none of which a static test can verify.

Three corollaries are specializations of patterns already documented elsewhere — name them and point, don't re-explain:

- **Per-shade validation** — when unioning shades of an entry from multiple sources, validate each shade independently and keep the clean ones, so one dirty shade does not reject a term's clean shades. A scope-containment specialization of fail-closed posture (see Related).
- **Canonical module, inlined at build time** — the deterministic core is one pure module, unit-tested *and* inlined into the workflow, pinned by a freshness test (see Related).
- **Consume the diff envelope verbatim** — the orchestrator applies `diff.removed` as produced, never re-deriving groups from the raw union (see Related).

## Why This Matters

Without the diff, a comprehensive rebuild of a human-curated artifact is a data-loss hazard — every regeneration risks dropping content a human added by hand, and the loss is silent. With it, the risk inverts: high recall becomes a feature, because the diff guarantees the human sees every add, change, and removal before anything is written. This is what lets the rebuild be both comprehensive (the gap-closing goal) and safe (curated content preserved).

The live gate proved it end to end: current-file trials surfaced 14-15 removed curated entries (e.g. `Learning`, `Skill`, `Converter`, `Pipeline`) for reconciliation rather than dropping them; the bootstrap-create trial (empty current file) was all-added with zero false-positive removals.

## When to Apply

- A dynamic workflow regenerates an artifact from scratch (not incremental in-place edits).
- The artifact is also human-curated or directly editable.
- High-recall extraction is desirable for completeness but yields a noisy/verbose draft.

Skip when the workflow only appends or edits in place and never regenerates the whole artifact, or when the artifact has no human-curated content to protect (a fully-derived index can be overwritten safely).

## Examples

The workflow is side-effect-free (the runtime has no filesystem): it returns the rebuilt body and the diff; the orchestrator reconciles and writes.

```
// workflow (deterministic module): classify every entry against the current artifact
const synth = synthesizeConcepts(extractorCandidates.concat(criticAdditions))
const diff  = diffConcepts(current_artifact_text, synth.body)   // { added, changed, removed }
return { status, body: synth.body, diff, counts, ... }

// orchestrator: reconcile BEFORE writing — the raw body already excludes `removed`
if (diff.removed.length) {
  // headless: re-inject removed curated entries; report them as recommendations
  // interactive: confirm each, re-inject the keepers
  body = reinjectCurated(synth.body, diff.removed)   // never write synth.body raw
}
write(artifact, body)
```

The failure mode this prevents (the original C0 prose had exactly this latent bug): "report removals, do not delete" followed by "write the returned body" — the body already omits the removals, so the write *is* the deletion. The fix is to make the write target the reconciled body, never the raw rebuild.

## Related

- `docs/solutions/skill-design/dynamic-workflow-conversion-live-boundary.md` — the runtime contracts this workflow must satisfy (args-as-JSON-string, no silent dispatch swallow, no filesystem in the runtime, mandatory live smoke gate). This pattern is the *safety design*; that doc is the *runtime plumbing*.
- `docs/solutions/architecture-patterns/workflow-fallback-parity-via-canonical-module.md` — the canonical-module + build-time-inline + freshness-test corollary, documented in full.
- `docs/solutions/skill-design/validation-gate-fail-closed-posture.md` — per-shade validation is a scope-containment specialization of fail-closed posture.
- `docs/solutions/skill-design/verbatim-copy-grouped-projection-from-script.md` — consume the diff envelope verbatim; never re-derive groups from the flat source.
- `docs/solutions/skill-design/loop-until-dry-counts-new-entities-not-facets.md` and `docs/solutions/skill-design/collision-resistant-artifact-names-in-fanout.md` — sibling learnings from the same `ce-compound-refresh` dynamic-workflow family (the B1 corpus-audit conversion).
