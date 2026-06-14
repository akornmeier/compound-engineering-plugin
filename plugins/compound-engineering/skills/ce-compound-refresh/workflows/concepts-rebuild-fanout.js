// ce-compound-refresh CONCEPTS.md rebuild fan-out — Claude Code dynamic workflow.
//
// Converts the repo-wide "Create CONCEPTS.md" bootstrap path from orchestrator
// prose into a background workflow: one extractor agent per repo subsystem
// surfaces candidate domain terms, a completeness-critic pass catches core nouns
// that friction-driven accretion never surfaced, and the deterministic synthesis
// module unions/clusters/validates them into the rebuilt glossary body. Only the
// final envelope (body + diff) enters the orchestrator's context — the per-
// subsystem extraction evidence stays in the workflow runtime.
//
// The workflow is SIDE-EFFECT-FREE: it returns the rebuilt body and a term-level
// diff against the current CONCEPTS.md; the orchestrator surfaces removals (R6),
// writes the file, runs the Discoverability Check, and commits (KTD4).
//
// SELF-CONTAINED ASSEMBLY: the Workflow runtime cannot import sibling files and
// requires `export const meta` to be the first statement. The deterministic
// synthesis logic therefore lives in the canonical, unit-tested module
// `workflows/concepts-synthesis.js`. At BUILD TIME, scripts/build-concepts-workflow.ts
// inlines that module (minus its trailing `export`) at the merge-module marker
// below and writes the committed, runnable `concepts-rebuild-fanout.generated.js`.
// As authored here this file is a TEMPLATE, not independently runnable
// (synthesizeConcepts/diffConcepts are undefined until assembly); regenerate
// after editing. A freshness test asserts the committed generated file matches
// its sources and keeps meta first.
//
// The Workflow runtime has NO filesystem access, so it never reads a subsystem
// file itself — the orchestrator passes each subsystem's PATH GLOBS in args
// (KTD2); the dispatched extractor and critic agents DO have file tools and Read
// the files they extract terms from, plus the qualifying-bar rules at
// vocab_rules_path. The module only ever touches agent-returned structured data.
//
// Inputs (args), produced by the orchestrator (Date.now() is unavailable in the
// runtime, so run_id is minted in the orchestrator — live-boundary contract 6,
// here only for traceability since CONCEPTS.md carries no date field):
//   subsystems          [{name, globs}]  the repo subsystems to fan out over (the fixed list maintained in SKILL.md)
//   vocab_rules_path    string  path to concepts-vocabulary.md (agents Read it)
//   current_concepts_text string  the current CONCEPTS.md text, "" if absent (bootstrap-create)
//   run_id              string  path-safe [A-Za-z0-9_-]+, for traceability

export const meta = {
  name: "ce-compound-refresh-concepts-rebuild",
  description:
    "Per-subsystem extractor fan-out + completeness-critic pass that rebuilds the repo-wide CONCEPTS.md glossary for ce-compound-refresh's bootstrap path",
  phases: [
    { title: "Extract", detail: "one extractor per repo subsystem, schema'd candidate terms" },
    { title: "Completeness", detail: "critic finds core domain nouns accretion missed" },
  ],
};

/* __MERGE_MODULE__ */
// Assembly inserts concepts-synthesis.js here, exposing dedupeTerms,
// clusterAndOrder(terms), validateGlossaryDiscipline(entry), injectPreamble(body),
// diffConcepts(currentText, newText), synthesizeConcepts(candidates), and the
// CONCEPTS_HEADING / CONCEPTS_PREAMBLE constants.

// ---- args ------------------------------------------------------------------
// The Workflow runtime may deliver `args` as an object OR a JSON string. Parse
// defensively — a naive `args || {}` keeps the raw string, so every A.field is
// undefined and the workflow silently rebuilds from an empty subsystem set.
let A = args;
if (typeof A === "string") {
  try {
    A = JSON.parse(A);
  } catch (e) {
    log("args was a non-JSON string; running with no subsystems: " + (e && e.message ? e.message : String(e)));
    A = {};
  }
}
A = A || {};

const SUBSYSTEMS = (Array.isArray(A.subsystems) ? A.subsystems : [])
  .filter((s) => s && typeof s.name === "string" && s.name)
  .map((s) => ({
    name: s.name,
    globs: Array.isArray(s.globs)
      ? s.globs.filter((g) => typeof g === "string" && g)
      : typeof s.globs === "string" && s.globs
        ? [s.globs]
        : [],
  }));
const VOCAB_RULES_PATH = typeof A.vocab_rules_path === "string" ? A.vocab_rules_path : "";
const CURRENT_CONCEPTS_TEXT = typeof A.current_concepts_text === "string" ? A.current_concepts_text : "";
const RUN_ID = typeof A.run_id === "string" && /^[A-Za-z0-9_-]+$/.test(A.run_id) ? A.run_id : "concepts-rebuild";

// Compact term schema (KTD8) — type/required/enum/items only, NO allOf/if/then.
// Glossary-only discipline is enforced deterministically in
// validateGlossaryDiscipline (a conditional schema keyword the runtime might
// reject would risk the silent-empty failure mode).
const EXTRACT_SCHEMA = {
  type: "object",
  required: ["terms"],
  properties: {
    terms: {
      type: "array",
      items: {
        type: "object",
        required: ["name", "definition"],
        properties: {
          name: { type: "string" },
          definition: { type: "string" },
          cluster: { type: "string" },
        },
      },
    },
  },
};

// Compact completeness-critic schema — the core nouns missing from the extracted set.
const CRITIC_SCHEMA = {
  type: "object",
  required: ["missing"],
  properties: {
    missing: {
      type: "array",
      items: {
        type: "object",
        required: ["name", "definition"],
        properties: {
          name: { type: "string" },
          definition: { type: "string" },
          cluster: { type: "string" },
        },
      },
    },
  },
};

// Concise qualifying-bar rubric — the canonical full version is
// references/concepts-vocabulary.md (passed by path; agents Read it). Inlined
// here because the workflow runtime cannot Read sibling files.
const RUBRIC = [
  "Extract the CORE DOMAIN NOUNS this subsystem exposes for the shared CONCEPTS.md glossary.",
  "A term qualifies when its meaning here is precise enough that a NEW ENGINEER would need it",
  "defined to follow conversations, tickets, or code. General programming vocabulary does NOT",
  "qualify (caches, queues, jobs, sessions), even when used heavily.",
  "",
  "GLOSSARY-ONLY DISCIPLINE — each entry must stand on its own. Definitions must NOT contain:",
  "- file paths, class names, function signatures, or table names,",
  "- specific config values (thresholds, counts, enum values that drift) — state the behavior, not the number,",
  "- status/owner/date metadata, or links to PRs/issues/channels.",
  "",
  "Per term return: name (the agreed word — pick one, not synonyms), a ONE-SENTENCE definition",
  "(what it means here, what makes it distinct from neighbors), and a cluster hint (the domain",
  "grouping it belongs to, e.g. the entity family or process it is part of).",
].join("\n");

function extractPrompt(s) {
  return [
    "Extract candidate domain terms from ONE subsystem of this repository for the shared CONCEPTS.md glossary.",
    "Subsystem: " + s.name,
    "Read these paths/globs with native file tools (Glob/Grep/Read):",
    s.globs.map((g) => "- " + g).join("\n"),
    VOCAB_RULES_PATH ? "\nRead the full qualifying-bar rules first: " + VOCAB_RULES_PATH : "",
    "",
    RUBRIC,
    "",
    "Derive terms from the DECLARED DOMAIN MODEL of this subsystem (its core types, primary",
    "abstractions, named processes, and top-level docs), not from a line-by-line trawl.",
    "Return a (possibly empty) terms array.",
  ]
    .filter(Boolean)
    .join("\n");
}

function criticPrompt(termNames) {
  return [
    "A repo-wide CONCEPTS.md glossary was just synthesized from per-subsystem extractors.",
    "Your job: find CORE domain nouns that are MISSING — the stable-central terms a system is",
    "built around that rarely break, so they rarely surface in a learning, yet a new engineer",
    "needs them defined to orient. This is the gap friction-driven accretion never reaches.",
    VOCAB_RULES_PATH ? "\nRead the qualifying-bar rules first: " + VOCAB_RULES_PATH : "",
    "",
    "Terms already in the synthesized set (do NOT re-report these):",
    termNames.length ? termNames.map((n) => "- " + n).join("\n") : "(none)",
    "",
    "Cross-check against the declared domain model in these subsystems (Read what you need):",
    SUBSYSTEMS.map((s) => "- " + s.name + ": " + s.globs.join(", ")).join("\n"),
    "",
    "Return ONLY the missing core nouns, each with a one-sentence glossary-only definition",
    "(no file paths, class/function names, config numbers, or links) and a cluster hint.",
    "Return an empty array if the set is already complete — do not pad it.",
  ]
    .filter(Boolean)
    .join("\n");
}

// Keep only well-formed candidate term objects (name + definition strings); the
// synthesis module unions/validates, but a malformed entry should never reach it.
function cleanTerms(terms) {
  return (Array.isArray(terms) ? terms : [])
    .filter((t) => t && typeof t.name === "string" && t.name && typeof t.definition === "string" && t.definition)
    .map((t) => ({ name: t.name, definition: t.definition, cluster: typeof t.cluster === "string" ? t.cluster : "" }));
}

// ---- extract ---------------------------------------------------------------
phase("Extract");

if (SUBSYSTEMS.length === 0) {
  // Not a silent empty run — log the boundary the live-boundary learning warns about.
  log("no subsystems supplied; returning a clean empty (preamble-only) rebuild");
}

const extractorResults = await parallel(
  SUBSYSTEMS.map((s) => () =>
    agent(extractPrompt(s), {
      label: "extract:" + s.name,
      phase: "Extract",
      model: "sonnet",
      schema: EXTRACT_SCHEMA,
    })
      .then((r) => ({ ok: true, name: s.name, terms: cleanTerms(r && r.terms) }))
      .catch((e) => {
        // Surface dispatch/runtime failures — a swallowed error reads as a
        // subsystem that "contributed no terms," silently shrinking the rebuild.
        log("extract " + s.name + " failed: " + (e && e.message ? e.message : String(e)));
        return { ok: false, name: s.name, terms: [] };
      }),
  ),
);

const rawCandidates = extractorResults.flatMap((r) => r.terms);
const extractorFailures = extractorResults.filter((r) => !r.ok).length;
const subsystemsWithTerms = extractorResults.filter((r) => r.terms.length > 0).length;

// First synthesis pass — gives the completeness-critic the current term set to
// cross-check against the declared domain model.
const firstPass = synthesizeConcepts(rawCandidates);

// ---- completeness critic ---------------------------------------------------
phase("Completeness");

let criticFailed = false;
const criticAdditions = await agent(criticPrompt(firstPass.terms.map((t) => t.name)), {
  label: "completeness-critic",
  phase: "Completeness",
  model: "sonnet",
  schema: CRITIC_SCHEMA,
})
  .then((r) => cleanTerms(r && r.missing))
  .catch((e) => {
    // Fail-closed: a swallowed critic error would let an incomplete map look
    // complete. Mark degraded so a missing critic is a visible signal (R3).
    log("completeness critic failed: " + (e && e.message ? e.message : String(e)));
    criticFailed = true;
    return [];
  });

// Final synthesis — extractor candidates plus the critic's missing core nouns,
// re-merged through the same deterministic pipeline (R3).
const finalCandidates = rawCandidates.concat(criticAdditions);
const synth = synthesizeConcepts(finalCandidates);
const diff = diffConcepts(CURRENT_CONCEPTS_TEXT, synth.body);

// ---- envelope --------------------------------------------------------------
const status = extractorFailures > 0 || criticFailed ? "degraded" : synth.status;

log(
  "CONCEPTS rebuild " +
    status +
    ": " +
    synth.terms.length +
    " terms from " +
    subsystemsWithTerms +
    "/" +
    SUBSYSTEMS.length +
    " subsystems" +
    (extractorFailures ? " (" + extractorFailures + " extractor failures)" : "") +
    (criticFailed ? " (critic failed)" : " (+" + criticAdditions.length + " critic additions)") +
    (synth.rejected.length ? " (" + synth.rejected.length + " glossary-discipline rejections)" : "") +
    "; diff +" +
    diff.added.length +
    " ~" +
    diff.changed.length +
    " -" +
    diff.removed.length,
);

return {
  status,
  body: synth.body,
  candidates: finalCandidates,
  clusters: synth.clusters,
  // Term-level diff against the current CONCEPTS.md; the orchestrator surfaces
  // `removed`/`changed` before writing — never a silent destructive rebuild (R6).
  diff,
  rejected: synth.rejected,
  counts: {
    subsystems: SUBSYSTEMS.length,
    subsystems_with_terms: subsystemsWithTerms,
    extractor_failures: extractorFailures,
    critic_failed: criticFailed,
    critic_additions: criticAdditions.length,
    raw_candidates: rawCandidates.length,
    terms: synth.terms.length,
    rejected: synth.rejected.length,
  },
  run_id: RUN_ID,
};
