import { describe, expect, test } from "bun:test"
import {
  synthesizeConcepts,
  diffConcepts,
  injectPreamble,
  CONCEPTS_PREAMBLE,
} from "../plugins/compound-engineering/skills/ce-compound-refresh/workflows/concepts-synthesis.js"

// U6 — eval for the ce-compound-refresh CONCEPTS.md rebuild pipeline.
//
// TWO LAYERS, split by determinism:
//   1. The deterministic synthesis (union-of-shades, glossary-discipline
//      rejection, clustering/ordering, preamble injection) and the new-vs-current
//      diff are exact-assertable here (variance = 0): given a fixed candidate set
//      and a fixed current-file text, the rebuilt body and the diff are byte-stable.
//   2. The model-mediated extraction (do the live extractors actually surface the
//      repo's core domain nouns, does the completeness-critic fire, does the diff
//      against the real CONCEPTS.md surface every removal?) is NOT assertable in
//      `bun test`. It is validated by the MANUAL LIVE SMOKE RUN — a required
//      acceptance gate whose recorded results are documented at the bottom of this
//      file (per dynamic-workflow-conversion-live-boundary.md).

// Repo-flavoured candidate ground truth. Two subsystems surface "Target" with
// different shades (must union, R5); "Rollup" carries a code identifier + file
// path (must be rejected by glossary discipline, R7).
const GROUND_TRUTH = [
  { name: "Target", definition: "An agent platform the CLI converts a plugin for.", cluster: "Conversion" },
  { name: "Target", definition: "Each target has a dedicated writer and converter.", cluster: "Conversion" },
  { name: "Converter", definition: "Translates a parsed Claude plugin into a target's format.", cluster: "Conversion" },
  { name: "Skill", definition: "A packaged unit of agent capability with frontmatter and references.", cluster: "Plugin" },
  { name: "Learning", definition: "A documented solution to a past problem under the solutions corpus.", cluster: "Knowledge" },
  { name: "Rollup", definition: "Produced by rollupClassifications in classify-rollup.js.", cluster: "Conversion" },
]

describe("deterministic synthesis — exact on the ground-truth candidates", () => {
  const synth = synthesizeConcepts(GROUND_TRUTH)

  test("the duplicated term unions into one entry with both shades (R5)", () => {
    expect(synth.terms.filter((t) => t.name === "Target").length).toBe(1)
    const target = synth.terms.find((t) => t.name === "Target")!
    expect(target.definition).toContain("An agent platform the CLI converts a plugin for.")
    expect(target.definition).toContain("Each target has a dedicated writer and converter.")
  })

  test("the glossary-discipline violator is rejected, not synthesized (R7)", () => {
    expect(synth.terms.map((t) => t.name)).not.toContain("Rollup")
    expect(synth.rejected.map((r) => r.name)).toContain("Rollup")
    expect(synth.body).not.toContain("### Rollup")
  })

  test("the rebuilt body carries the canonical preamble exactly once, at the top", () => {
    expect(synth.body.indexOf("# Concepts")).toBe(0)
    expect(synth.body.split(CONCEPTS_PREAMBLE).length - 1).toBe(1)
  })

  test("byte-identical across scrambled candidate order (variance = 0)", () => {
    const a = synthesizeConcepts(GROUND_TRUTH)
    const b = synthesizeConcepts([...GROUND_TRUTH].reverse())
    expect(a.body).toBe(b.body)
    expect(JSON.stringify(a.clusters)).toBe(JSON.stringify(b.clusters))
  })
})

describe("no-silent-removal diff — exact on a planted current file (R6)", () => {
  const synth = synthesizeConcepts(GROUND_TRUTH)

  test("a curated entry in the current file absent from the rebuild surfaces as removed", () => {
    // The current file has every rebuilt term PLUS a hand-curated entry the
    // rebuild did not reproduce. A comprehensive rebuild must surface it, never
    // silently drop it.
    const current = injectPreamble(
      synth.body.replace(/^# Concepts\n\n> [^\n]*\n\n?/, "") +
        "\n## Curated\n\n### Lodestar\nA hand-curated entry no extractor surfaced.\n",
    )
    const diff = diffConcepts(current, synth.body)
    expect(diff.removed.map((e) => e.name)).toContain("Lodestar")
  })

  test("the bootstrap-create case (empty current) classifies every term added, none removed", () => {
    for (const empty of ["", null, undefined]) {
      const diff = diffConcepts(empty as any, synth.body)
      expect(diff.removed).toEqual([])
      expect(diff.changed).toEqual([])
      expect(diff.added.length).toBe(synth.terms.length)
    }
  })
})

// ===========================================================================
// LIVE SMOKE RUN — required acceptance gate (results recorded after dispatch)
// ===========================================================================
//
// `bun test` cannot dispatch the Workflow tool, so the live run is performed by
// invoking the real Workflow against the actual repo subsystems with the
// committed concepts-rebuild-fanout.generated.js, N>=3 trials. Rerun by passing
//   { subsystems: [<the 8 subsystems from SKILL.md, name + globs>],
//     vocab_rules_path: "plugins/compound-engineering/skills/ce-compound-refresh/references/concepts-vocabulary.md",
//     current_concepts_text: "<the current CONCEPTS.md text, or '' for the bootstrap-create trial>",
//     run_id: "concepts-rebuild-smoke" }
// as `args` to the Workflow tool with `script` = the generated file's contents.
//
// Asserted at the live boundary (not here):
//   - Envelope `status: complete`, non-zero subagent_tokens, every subsystem
//     produced candidates — not an empty silent run.
//   - The rebuilt body contains the canonical preamble and is non-empty.
//   - The completeness-critic fired (counts.critic_additions traceable, R3) — not
//     silently skipped.
//   - The diff against the current CONCEPTS.md surfaces every removed/changed
//     curated entry — none silently dropped (R6).
//   - One trial against an empty current_concepts_text completes with every term
//     `added` and no false-positive removal (the bootstrap-create case).
//   - Across N trials, >=75% of unique core-noun terms appear in all N trials
//     (ranged, not exact — synthesis is model-mediated).
//
// RECORDED — (PENDING live dispatch)
//
//   | trial | current file | agents | subagent_tokens | status | terms | critic adds | diff (a/c/r) |
//   |-------|--------------|--------|-----------------|--------|-------|-------------|--------------|
//   | t1    | current      |        |                 |        |       |             |              |
//   | t2    | current      |        |                 |        |       |             |              |
//   | t3    | empty (boot) |        |                 |        |       |             |              |
