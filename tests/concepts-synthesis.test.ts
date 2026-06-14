import { describe, expect, test } from "bun:test"
import {
  dedupeTerms,
  clusterAndOrder,
  validateGlossaryDiscipline,
  injectPreamble,
  diffConcepts,
  synthesizeConcepts,
  CONCEPTS_PREAMBLE,
} from "../plugins/compound-engineering/skills/ce-compound-refresh/workflows/concepts-synthesis.js"

// U1 — the deterministic core of the CONCEPTS.md rebuild workflow. The safety-
// critical operations are the union-of-shades dedup (R5) and the no-silent-
// removal diff (R6); the glossary-discipline validation (R7) and deterministic
// clustering/ordering (R7) are the quality gates. Tested test-first per the
// plan's execution note.

// ---------------------------------------------------------------------------
// dedupeTerms — union of shades (R5)
// ---------------------------------------------------------------------------

describe("dedupeTerms unions shades (R5)", () => {
  test("the same term from two subsystems collapses to ONE entry, shades unioned (not most-recent-wins, not duplicated)", () => {
    const candidates = [
      { name: "Reservation", definition: "A future commitment to seat a Party.", cluster: "Booking" },
      { name: "reservation", definition: "Owns a Party but not a Table.", cluster: "Booking" },
    ]
    const terms = dedupeTerms(candidates)
    expect(terms.length).toBe(1)
    // Union, not most-recent-wins: BOTH shades survive in the merged definition.
    expect(terms[0].definition).toContain("A future commitment to seat a Party.")
    expect(terms[0].definition).toContain("Owns a Party but not a Table.")
  })

  test("output is order-independent — scrambling the candidates yields the same merged definition", () => {
    const a = [
      { name: "Seating", definition: "Beta shade.", cluster: "Booking" },
      { name: "Seating", definition: "Alpha shade.", cluster: "Booking" },
    ]
    const b = [
      { name: "Seating", definition: "Alpha shade.", cluster: "Booking" },
      { name: "Seating", definition: "Beta shade.", cluster: "Booking" },
    ]
    expect(dedupeTerms(a)[0].definition).toBe(dedupeTerms(b)[0].definition)
  })

  test("an identical shade repeated does not duplicate inside the merged definition", () => {
    const terms = dedupeTerms([
      { name: "Party", definition: "The guests committed to a Reservation.", cluster: "Booking" },
      { name: "Party", definition: "The guests committed to a Reservation.", cluster: "Booking" },
    ])
    expect(terms.length).toBe(1)
    const occurrences = terms[0].definition.split("The guests committed to a Reservation.").length - 1
    expect(occurrences).toBe(1)
  })

  test("distinct terms are preserved as distinct entries", () => {
    const terms = dedupeTerms([
      { name: "Reservation", definition: "def one", cluster: "Booking" },
      { name: "Table", definition: "def two", cluster: "Booking" },
    ])
    expect(terms.length).toBe(2)
  })

  test("dominantCluster tie-breaks alphabetically (deterministic guarantee)", () => {
    const terms = dedupeTerms([
      { name: "Term", definition: "shade one", cluster: "Zeta" },
      { name: "Term", definition: "shade two", cluster: "Alpha" },
    ])
    expect(terms.length).toBe(1)
    expect(terms[0].cluster).toBe("Alpha")
  })
})

// ---------------------------------------------------------------------------
// validateGlossaryDiscipline — glossary-only discipline (R7)
// ---------------------------------------------------------------------------

describe("validateGlossaryDiscipline rejects implementation specifics (R7)", () => {
  test("a clean domain entry passes", () => {
    const r = validateGlossaryDiscipline({
      name: "Reservation",
      definition: "A future commitment to seat a Party at a specified date and time.",
    })
    expect(r.ok).toBe(true)
    expect(r.violations).toEqual([])
  })

  test("a file path in the definition is rejected", () => {
    const r = validateGlossaryDiscipline({
      name: "Workflow",
      definition: "Lives in workflows/classify-rollup.js and runs the audit.",
    })
    expect(r.ok).toBe(false)
    expect(r.violations).toContain("file_path")
  })

  test("a code identifier (intercaps) is rejected", () => {
    const r = validateGlossaryDiscipline({
      name: "Rollup",
      definition: "Computed by rollupClassifications over the verdicts.",
    })
    expect(r.ok).toBe(false)
    expect(r.violations).toContain("code_identifier")
  })

  test("a config/threshold value (digit) is rejected", () => {
    const r = validateGlossaryDiscipline({
      name: "Confidence",
      definition: "Surfaces at 50 and fixes at 75.",
    })
    expect(r.ok).toBe(false)
    expect(r.violations).toContain("config_value")
  })

  test("a markdown link or URL is rejected", () => {
    const r = validateGlossaryDiscipline({
      name: "Spec",
      definition: "Defined in [the spec](https://example.com/spec).",
    })
    expect(r.ok).toBe(false)
    expect(r.violations).toContain("link")
  })
})

// ---------------------------------------------------------------------------
// clusterAndOrder — deterministic clustering + ordering (R7)
// ---------------------------------------------------------------------------

describe("clusterAndOrder is deterministic across scrambled input (R7)", () => {
  const scrambled = [
    { name: "Table", definition: "d", cluster: "Booking" },
    { name: "Aggregate", definition: "d", cluster: "Workflow" },
    { name: "Party", definition: "d", cluster: "Booking" },
    { name: "Reservation", definition: "d", cluster: "Booking" },
  ]
  const ordered = [
    { name: "Reservation", definition: "d", cluster: "Booking" },
    { name: "Party", definition: "d", cluster: "Booking" },
    { name: "Aggregate", definition: "d", cluster: "Workflow" },
    { name: "Table", definition: "d", cluster: "Booking" },
  ]

  test("same clusters and same within-cluster order regardless of input order", () => {
    expect(clusterAndOrder(scrambled)).toEqual(clusterAndOrder(ordered))
  })

  test("clusters are sorted and terms within a cluster are sorted by name", () => {
    const result = clusterAndOrder(scrambled)
    expect(result.map((c) => c.cluster)).toEqual(["Booking", "Workflow"])
    expect(result[0].terms.map((t) => t.name)).toEqual(["Party", "Reservation", "Table"])
  })
})

// ---------------------------------------------------------------------------
// injectPreamble — canonical preamble exactly once at the top
// ---------------------------------------------------------------------------

describe("injectPreamble places the canonical preamble exactly once at the top", () => {
  test("preamble + heading appear once, at the very top", () => {
    const body = injectPreamble("### Reservation\nA future commitment.\n")
    expect(body.indexOf("# Concepts")).toBe(0)
    expect(body.split(CONCEPTS_PREAMBLE).length - 1).toBe(1)
    // The heading precedes the first entry.
    expect(body.indexOf("# Concepts")).toBeLessThan(body.indexOf("### Reservation"))
  })
})

// ---------------------------------------------------------------------------
// diffConcepts — no silent removal (R6)
// ---------------------------------------------------------------------------

describe("diffConcepts classifies added / removed / changed (R6)", () => {
  const current = injectPreamble(
    "### Reservation\nA future commitment to seat a Party.\n\n### Table\nA physical seating unit.\n",
  )

  test("a curated entry present in current but absent in new is flagged removed (never silently dropped)", () => {
    const next = injectPreamble("### Reservation\nA future commitment to seat a Party.\n")
    const diff = diffConcepts(current, next)
    expect(diff.removed.map((e) => e.name)).toContain("Table")
    expect(diff.added).toEqual([])
    expect(diff.changed).toEqual([])
  })

  test("a definition change is classified changed, not added/removed", () => {
    const next = injectPreamble(
      "### Reservation\nA future commitment to seat a Party at a specified time.\n\n### Table\nA physical seating unit.\n",
    )
    const diff = diffConcepts(current, next)
    expect(diff.changed.map((e) => e.name)).toContain("Reservation")
    expect(diff.removed).toEqual([])
    expect(diff.added).toEqual([])
  })

  test("a genuinely new term is classified added", () => {
    const next = injectPreamble(
      "### Reservation\nA future commitment to seat a Party.\n\n### Table\nA physical seating unit.\n\n### Seating\nThe act of placing a Party at a Table.\n",
    )
    const diff = diffConcepts(current, next)
    expect(diff.added.map((e) => e.name)).toContain("Seating")
    expect(diff.removed).toEqual([])
    expect(diff.changed).toEqual([])
  })

  test("null/empty current text is the bootstrap-create case: every term added, nothing removed", () => {
    const next = injectPreamble("### Reservation\nA future commitment to seat a Party.\n")
    for (const empty of [null, undefined, "", "   "]) {
      const diff = diffConcepts(empty as any, next)
      expect(diff.added.map((e) => e.name)).toEqual(["Reservation"])
      expect(diff.removed).toEqual([])
      expect(diff.changed).toEqual([])
    }
  })
})

// ---------------------------------------------------------------------------
// synthesizeConcepts — composition
// ---------------------------------------------------------------------------

describe("synthesizeConcepts composes the deterministic pipeline", () => {
  test("a clean candidate set produces a clustered body with the preamble once", () => {
    const synth = synthesizeConcepts([
      { name: "Reservation", definition: "A future commitment to seat a Party.", cluster: "Booking" },
      { name: "Table", definition: "A physical seating unit.", cluster: "Booking" },
    ])
    expect(synth.status).toBe("complete")
    expect(synth.body.indexOf("# Concepts")).toBe(0)
    expect(synth.body.split(CONCEPTS_PREAMBLE).length - 1).toBe(1)
    expect(synth.body).toContain("### Reservation")
    expect(synth.body).toContain("### Table")
    expect(synth.terms.length).toBe(2)
  })

  test("glossary-discipline violators are excluded from the body and reported as rejected (R7)", () => {
    const synth = synthesizeConcepts([
      { name: "Reservation", definition: "A future commitment to seat a Party.", cluster: "Booking" },
      { name: "Rollup", definition: "Computed by rollupClassifications in classify-rollup.js.", cluster: "Workflow" },
    ])
    expect(synth.terms.map((t) => t.name)).toEqual(["Reservation"])
    expect(synth.rejected.map((r) => r.name)).toContain("Rollup")
    expect(synth.body).not.toContain("### Rollup")
  })

  test("an empty candidate set yields a clean preamble-only body with a no-terms status", () => {
    const synth = synthesizeConcepts([])
    expect(synth.status).toBe("empty")
    expect(synth.terms).toEqual([])
    expect(synth.body.split(CONCEPTS_PREAMBLE).length - 1).toBe(1)
    expect(synth.body).not.toContain("###")
  })

  test("a term with one dirty shade keeps its clean shades (no contamination, R7)", () => {
    const synth = synthesizeConcepts([
      { name: "Widget", definition: "A reusable unit of UI composition.", cluster: "UI" },
      { name: "Widget", definition: "Configured with a timeout of 30 seconds.", cluster: "UI" },
    ])
    const widget = synth.terms.find((t) => t.name === "Widget")
    expect(widget).toBeDefined()
    expect(widget!.definition).toContain("A reusable unit of UI composition.")
    expect(widget!.definition).not.toContain("30") // the dirty shade is dropped, not merged in
    expect(synth.rejected.map((r) => r.name)).not.toContain("Widget")
  })

  test("a term whose every shade violates discipline is still rejected", () => {
    const synth = synthesizeConcepts([
      { name: "Widget", definition: "Built by widgetFactory() each render.", cluster: "UI" },
      { name: "Widget", definition: "Timeout is 30 seconds.", cluster: "UI" },
    ])
    expect(synth.terms.map((t) => t.name)).not.toContain("Widget")
    expect(synth.rejected.map((r) => r.name)).toContain("Widget")
  })

  test("terms with no cluster hint render flat — ### entries with no ## cluster heading", () => {
    const synth = synthesizeConcepts([{ name: "Solo", definition: "A term with no cluster hint.", cluster: "" }])
    expect(synth.body).toContain("### Solo")
    expect(synth.body).not.toMatch(/^## /m) // no cluster heading; only `# Concepts` and `### Solo`
  })
})
