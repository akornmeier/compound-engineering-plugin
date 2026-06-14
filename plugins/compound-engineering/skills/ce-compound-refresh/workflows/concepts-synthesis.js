// Deterministic core of ce-compound-refresh's CONCEPTS.md rebuild workflow:
// union-of-shades dedup, glossary-only structural validation, deterministic
// clustering + ordering, canonical-preamble injection, and the new-vs-current
// term diff that makes the comprehensive rebuild non-destructive.
//
// Pure module: no Workflow/Agent/filesystem dependencies. It is importable by
// `bun test` AND designed to be inlined into the dynamic workflow script (the
// Workflow runtime is self-contained and cannot `import` a sibling file, so
// concepts-rebuild-fanout.js prepends this module's function bodies; the single
// trailing `export` line is the only thing that must be stripped on inline).
// The prose fallback (SKILL.md "Workflow acceleration (repo-wide rebuild)"
// subsection) names these functions and restates their rules VERBATIM, so the
// workflow path and the fallback cannot diverge (R8, R9).
//
// Faithful to:
//   plugins/compound-engineering/skills/ce-compound-refresh/references/concepts-vocabulary.md
//     (union-of-shades, glossary-only discipline, opinionated single vocabulary)
//   plugins/compound-engineering/skills/ce-compound-refresh/SKILL.md Phase 4.5
//     (the canonical preamble, mirrored in CONCEPTS_PREAMBLE below)
//
// THE SAFETY INVARIANT, stated once (R6): the comprehensive rebuild never
// SILENTLY removes a curated entry. The preamble explicitly permits direct human
// edits, so a rebuild that dropped hand-curated vocabulary would be data loss.
// diffConcepts classifies every current entry as added / removed / changed; the
// orchestrator surfaces removals (headless: as recommendations; interactive:
// confirmed) before writing — nothing is dropped without a visible signal.

// The `# Concepts` heading and the canonical preamble that anchors every rebuilt
// file. Kept byte-identical to SKILL.md Phase 4.5 step 5; a U4 parity guard pins
// the prose-fallback citation to the same source.
const CONCEPTS_HEADING = "# Concepts";
const CONCEPTS_PREAMBLE =
  "Shared domain vocabulary for this project — entities, named processes, and status concepts with project-specific meaning. Seeded with core domain vocabulary, then accretes as ce-compound and ce-compound-refresh process learnings; direct edits are fine. Glossary only, not a spec or catch-all.";

function strcmp(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Normalized comparison key for a term name: a term is "the same term" across
// subsystems regardless of casing or surrounding whitespace.
function termKey(name) {
  return String(name == null ? "" : name).trim().toLowerCase();
}

/**
 * Union candidate terms surfacing from multiple subsystem extractors into one
 * entry per term (R5). NOT most-recent-wins and NOT duplicated: when the same
 * term arrives with different shades of definition, the distinct shades are
 * collected, de-duplicated, deterministically ordered, and joined — every shade
 * survives. Output order does not depend on input order (a parallel fan-out
 * returns in arbitrary order).
 *
 * @param {Array<{name?:string, definition?:string, cluster?:string}>} candidates
 * @returns {Array<{name, definition, cluster}>} one merged term per distinct name, name-sorted
 */
function dedupeTerms(candidates) {
  const groups = new Map(); // key -> { names:Set, defs:Set, clusters:[] }
  for (const c of Array.isArray(candidates) ? candidates : []) {
    if (!c || typeof c !== "object") continue;
    const key = termKey(c.name);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, { names: new Set(), defs: new Set(), clusters: [] });
    const g = groups.get(key);
    const name = String(c.name).trim();
    if (name) g.names.add(name);
    const def = typeof c.definition === "string" ? c.definition.trim() : "";
    if (def) g.defs.add(def);
    const cluster = typeof c.cluster === "string" ? c.cluster.trim() : "";
    if (cluster) g.clusters.push(cluster);
  }

  const terms = [];
  for (const g of groups.values()) {
    // Canonical spelling: among distinct spellings, the sort-first one. Uppercase
    // sorts before lowercase, so "Reservation" wins over "reservation".
    const name = [...g.names].sort(strcmp)[0] || "";
    // Union of shades: distinct definitions, deterministically ordered. `shades`
    // is carried so synthesizeConcepts can validate each shade independently (a
    // single dirty shade must not contaminate and reject the clean ones);
    // `definition` is the full join for callers that want the unioned text.
    const shades = [...g.defs].sort(strcmp);
    const definition = shades.join(" ");
    terms.push({ name, definition, cluster: dominantCluster(g.clusters), shades });
  }
  terms.sort((a, b) => strcmp(termKey(a.name), termKey(b.name)));
  return terms;
}

// Most-frequent non-empty cluster hint for a term, tie-broken alphabetically so
// the choice is deterministic. Empty when no subsystem supplied a hint.
function dominantCluster(clusters) {
  const counts = new Map();
  for (const c of clusters) counts.set(c, (counts.get(c) || 0) + 1);
  let best = "";
  let bestCount = 0;
  for (const name of [...counts.keys()].sort(strcmp)) {
    const n = counts.get(name);
    if (n > bestCount) {
      best = name;
      bestCount = n;
    }
  }
  return best;
}

// Glossary-only discipline patterns (R7). The extractors are told the qualifying
// bar, but these are the deterministic backstop that rejects implementation
// specifics the model let through — the file must stand on its own.
// - file_path: a filename with a code/doc extension, or a multi-segment path.
// - code_identifier: an intercaps word (camelCase / PascalCase-with-internal-caps);
//   plain domain nouns like "Reservation" or all-caps like "POUR" do not match.
// - config_value: any digit — current-config thresholds/counts/enum values drift,
//   so "state the behavior, not the number" (concepts-vocabulary.md).
// - link: a markdown link or URL.
const GLOSSARY_VIOLATION_PATTERNS = [
  ["file_path", /\b[\w-]+\.(?:js|ts|tsx|jsx|json|md|ya?ml|rb|py|go|rs|sh|txt|html|css)\b/i],
  ["file_path", /(?:[\w.-]+\/){2,}[\w.-]+/],
  ["code_identifier", /\b[A-Za-z]*[a-z][A-Za-z]*[A-Z][A-Za-z]*\b/],
  ["config_value", /\d/],
  ["link", /\]\(|https?:\/\//],
];

/**
 * Validate one entry against glossary-only discipline (R7). Returns the list of
 * violated rule names (empty => clean). Checks the definition and the name.
 *
 * @param {{name?:string, definition?:string}} entry
 * @returns {{ok:boolean, violations:string[]}}
 */
function validateGlossaryDiscipline(entry) {
  const text = [entry && entry.name, entry && entry.definition].filter((s) => typeof s === "string").join(" ");
  const violations = [];
  for (const [label, re] of GLOSSARY_VIOLATION_PATTERNS) {
    if (re.test(text) && !violations.includes(label)) violations.push(label);
  }
  return { ok: violations.length === 0, violations };
}

/**
 * Cluster terms by their cluster hint and order both clusters and within-cluster
 * terms deterministically (R7). Terms with no hint collapse into one unnamed
 * group (rendered flat). Output is a function of content only, never input order.
 *
 * @param {Array<{name, definition, cluster}>} terms
 * @returns {Array<{cluster:string, terms:Array}>}
 */
function clusterAndOrder(terms) {
  const byCluster = new Map();
  for (const t of Array.isArray(terms) ? terms : []) {
    if (!t || typeof t !== "object") continue;
    const cluster = typeof t.cluster === "string" ? t.cluster.trim() : "";
    if (!byCluster.has(cluster)) byCluster.set(cluster, []);
    byCluster.get(cluster).push(t);
  }
  const clusters = [];
  for (const cluster of [...byCluster.keys()].sort(strcmp)) {
    const inCluster = byCluster.get(cluster).slice().sort((a, b) => strcmp(termKey(a.name), termKey(b.name)));
    clusters.push({ cluster, terms: inCluster });
  }
  return clusters;
}

// Render ordered clusters to the entry markdown (no preamble). A non-empty
// cluster gets a `##` heading; the unnamed group renders flat. injectPreamble
// owns the heading + preamble, so this never emits them (keeps the preamble
// appearing exactly once).
function renderEntries(clusters) {
  const blocks = [];
  for (const { cluster, terms } of clusters) {
    const lines = [];
    if (cluster) lines.push("## " + cluster + "\n");
    for (const t of terms) {
      lines.push("### " + t.name);
      lines.push((t.definition || "").trim());
      lines.push("");
    }
    blocks.push(lines.join("\n").trim());
  }
  return blocks.filter(Boolean).join("\n\n");
}

/**
 * Prepend the canonical `# Concepts` heading and preamble to an entry body,
 * exactly once at the top. `body` is the rendered entries (no heading/preamble).
 */
function injectPreamble(body) {
  const entries = typeof body === "string" ? body.trim() : "";
  const head = CONCEPTS_HEADING + "\n\n> " + CONCEPTS_PREAMBLE + "\n";
  return entries ? head + "\n" + entries + "\n" : head;
}

// Parse `### Term` entries out of a CONCEPTS.md text into a name-keyed map. A
// `#`/`##` heading (top heading or cluster) ends the current entry; the `>`
// preamble line is never inside an entry, so it is naturally excluded.
function parseConceptEntries(text) {
  const map = new Map();
  if (typeof text !== "string") return map;
  let current = null;
  let buf = [];
  const flush = () => {
    if (current) {
      const definition = buf.join(" ").replace(/\s+/g, " ").trim();
      map.set(termKey(current), { name: current, definition });
    }
    current = null;
    buf = [];
  };
  for (const line of text.split("\n")) {
    const m = line.match(/^###\s+(.+?)\s*$/);
    if (m) {
      flush();
      current = m[1].trim();
      continue;
    }
    if (/^#{1,2}\s/.test(line)) {
      flush();
      continue;
    }
    if (current) buf.push(line);
  }
  flush();
  return map;
}

/**
 * Diff a newly-synthesized CONCEPTS.md body against the current file text (R6).
 * Classifies every term as added (new only), removed (current only — the
 * no-silent-removal signal), or changed (definition differs). A null/empty
 * `currentText` is the bootstrap-create case: every term is `added`, nothing is
 * `removed`. Deterministic: results are name-sorted.
 *
 * @returns {{added:Array, removed:Array, changed:Array}}
 */
function diffConcepts(currentText, newText) {
  const cur = parseConceptEntries(typeof currentText === "string" ? currentText : "");
  const next = parseConceptEntries(newText);

  const added = [];
  const removed = [];
  const changed = [];

  for (const [key, e] of next) {
    if (!cur.has(key)) added.push({ name: e.name, definition: e.definition });
    else if (cur.get(key).definition !== e.definition)
      changed.push({ name: e.name, before: cur.get(key).definition, after: e.definition });
  }
  for (const [key, e] of cur) {
    if (!next.has(key)) removed.push({ name: e.name, definition: e.definition });
  }

  added.sort((a, b) => strcmp(termKey(a.name), termKey(b.name)));
  removed.sort((a, b) => strcmp(termKey(a.name), termKey(b.name)));
  changed.sort((a, b) => strcmp(termKey(a.name), termKey(b.name)));
  return { added, removed, changed };
}

/**
 * Compose the deterministic rebuild pipeline: union shades (R5), reject
 * glossary-discipline violators (R7), cluster + order (R7), render, and inject
 * the canonical preamble. Returns the rebuilt body plus the structured pieces
 * the workflow envelope carries. `status` is `empty` when no term qualified (a
 * clean preamble-only body), else `complete`.
 *
 * @param {Array<{name, definition, cluster}>} candidates
 * @returns {{status, body, terms, clusters, rejected, counts}}
 */
function synthesizeConcepts(candidates) {
  const merged = dedupeTerms(candidates);
  const terms = [];
  const rejected = [];
  for (const t of merged) {
    // Validate each shade independently, keeping the clean ones — a single dirty
    // shade (one extractor leaked a digit, code identifier, path, or link) must
    // not contaminate and drop the clean shades of the same term (R7 without
    // over-rejection). A dirty NAME contaminates every shade, so the term is
    // rejected outright; if no shade survives, the term has no valid definition.
    const shades = Array.isArray(t.shades) && t.shades.length ? t.shades : [t.definition];
    const cleanShades = shades.filter((s) => validateGlossaryDiscipline({ name: t.name, definition: s }).ok);
    if (cleanShades.length === 0) {
      rejected.push({ name: t.name, definition: t.definition, violations: validateGlossaryDiscipline(t).violations });
    } else {
      terms.push({ name: t.name, definition: cleanShades.join(" "), cluster: t.cluster });
    }
  }
  const clusters = clusterAndOrder(terms);
  const body = injectPreamble(renderEntries(clusters));
  return {
    status: terms.length ? "complete" : "empty",
    body,
    terms,
    clusters,
    rejected,
    counts: {
      candidates: Array.isArray(candidates) ? candidates.length : 0,
      merged: merged.length,
      terms: terms.length,
      rejected: rejected.length,
    },
  };
}

export {
  dedupeTerms,
  clusterAndOrder,
  validateGlossaryDiscipline,
  injectPreamble,
  diffConcepts,
  synthesizeConcepts,
  CONCEPTS_HEADING,
  CONCEPTS_PREAMBLE,
};
