---
title: "Recover injectivity with a hash suffix when deriving fan-out artifact filenames from paths"
date: 2026-06-14
category: skill-design
module: compound-engineering / ce-compound-refresh
problem_type: design_pattern
component: tooling
severity: high
applies_when:
  - "A fan-out dispatches one subagent per item and each writes a per-item artifact file the orchestrator reads back"
  - "An artifact or output filename is derived from an input path (or other string) via a character-collapsing sanitizer"
  - "Inlining a filename helper into a Workflow runtime where Date.now/Math.random are unavailable"
tags:
  - fan-out
  - artifact-naming
  - determinism
  - injective
  - hashing
  - subagent
  - skill-design
---

# Recover injectivity with a hash suffix when deriving fan-out artifact filenames from paths

## Context

`ce-compound-refresh`'s corpus-audit workflow fans out one classifier subagent per `docs/solutions/` doc. Each subagent writes its per-doc analysis to a scratch file whose name is derived from the doc's path, and the orchestrator reads those files back to apply the central edits. The first implementation built the filename with a readable character-collapse transform — replace every run of non-filename characters with `_`:

```js
// corpus-audit-fanout.js (original)
function safeName(p) {
  return p.replace(/[^A-Za-z0-9_.-]+/g, "_");
}
```

A Copilot review on PR #29 flagged that this transform is **not injective**: distinct input paths collapse to the same filename, so two subagents write the same artifact file and silently overwrite each other.

> safeName() collapses many distinct paths to the same filename (e.g. `docs/solutions/a/b.md` and `docs/solutions/a_b.md` both become `docs_solutions_a_b.md`). Since the artifact filename is derived from the path, this can cause subagents to overwrite each other's analysis files, leading to incorrect updates applied by the orchestrator. (Copilot review, PR #29)

## Guidance

When a filename (or any key) is derived from a richer string by a lossy, human-readable transform, the transform alone cannot be the identity — collapsing distinct characters to a common one destroys injectivity. Recover it by appending a short **deterministic hash of the full original string**:

```js
// Per-doc artifact filename stem. The readable transform (non-filename chars
// collapsed to `_`) is NOT injective on its own, so a short deterministic hash
// of the FULL path is appended.
function safeName(p) {
  return p.replace(/[^A-Za-z0-9_.-]+/g, "_") + "-" + fnv1a(p);
}

// 32-bit FNV-1a, base36. Deterministic (no Date.now/Math.random), so the same
// path always maps to the same artifact file.
function fnv1a(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}
```

Two properties matter:

- **The hash is taken over the full, pre-transform string**, so paths that collapse to the same readable stem still get distinct suffixes. The readable stem stays for human legibility; the hash carries the uniqueness.
- **The hash is deterministic and self-contained** — FNV-1a uses no `Date.now()` / `Math.random()`. That is required here because the helper is inlined into the Workflow runtime, which throws on both (see `dynamic-workflow-conversion-live-boundary.md`). A non-deterministic suffix would also break any later run that needs to re-derive the same filename for the same input.

## Why This Matters

The failure is silent and corrupts results rather than crashing. When two fan-out items map to one artifact file:

1. The second subagent's write clobbers the first's analysis.
2. The orchestrator reads back one analysis but believes it has both.
3. It applies one item's recommended edits to a **different** item — in the corpus-audit case, one doc's Update/Consolidate instructions land on an unrelated doc.

Nothing errors; the run reports success. A char-collapsing sanitizer feels safe because it produces valid, readable filenames — the lost injectivity is invisible until two real inputs happen to collide.

## When to Apply

- Any fan-out where each parallel worker writes a per-item file the orchestrator later reads back keyed by the derived name.
- Any time a filename, cache key, or map key is produced from a richer string by a transform that can map two distinct inputs to the same output (lowercasing, separator collapsing, truncation, slug sanitizing).
- Especially when the helper runs inside a constrained runtime (Workflow tool, sandboxed eval) where the obvious non-deterministic uniqueness sources (`Date.now`, `Math.random`, a counter shared across isolates) are unavailable or unsafe — a deterministic content hash is the portable answer.

## Examples

Before (collision-prone) and after (collision-resistant):

```
docs/solutions/a/b.md   -> docs_solutions_a_b.md          # collides
docs/solutions/a_b.md   -> docs_solutions_a_b.md          # collides

docs/solutions/a/b.md   -> docs_solutions_a_b.md-<hashA>  # distinct
docs/solutions/a_b.md   -> docs_solutions_a_b.md-<hashB>  # distinct
```

The same fix appears in both the canonical module (`classify-rollup.js`) and the generated workflow artifact; per the build-time parity pattern, the fix was applied in the canonical source and the generated file regenerated, never hand-edited.

## Related

- [dynamic-workflow-conversion-live-boundary.md](dynamic-workflow-conversion-live-boundary.md) — why the suffix must be deterministic: the Workflow runtime throws on `Date.now()`/`Math.random()`, and the orchestrator must pre-create the scratch dir these artifacts are written into
- [deterministic-sort-before-committing-model-output.md](deterministic-sort-before-committing-model-output.md) — sibling determinism rule for fan-out output the orchestrator consumes
- [verbatim-copy-grouped-projection-from-script.md](verbatim-copy-grouped-projection-from-script.md) — companion correctness rule for projecting per-item script output without re-derivation
- Source: PR #29 review thread (#discussion_r3408394501) and `plugins/compound-engineering/skills/ce-compound-refresh/workflows/classify-rollup.js`
