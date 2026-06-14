import { Glob } from "bun"
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "fs/promises"
import { tmpdir } from "os"
import path from "path"
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import {
  assembleConceptsWorkflow,
  GENERATED_PATH,
} from "../scripts/build-concepts-workflow"
import { transformContentForCodex } from "../src/utils/codex-content"
import { transformSkillContentForOpenCode } from "../src/converters/claude-to-opencode"
import { parseFrontmatter } from "../src/utils/frontmatter"
import { copySkillDir } from "../src/utils/files"

// U4 — build invariants, live-boundary source guards, cross-platform
// portability, prose-fallback parity, and subsystem-glob resolution for the
// ce-compound-refresh CONCEPTS.md rebuild dynamic workflow.
//
// The workflow is Claude-Code-only; the guard's prose fallback is the
// cross-platform safety net. The live run (agents actually dispatching) is NOT
// assertable in `bun test` — it is the mandatory live-smoke acceptance gate
// (U6). What IS assertable here: the build contract (freshness, meta-first,
// syntax, inlined fns, the live-boundary contracts pinned at source level), the
// prose-fallback parity with the module's function names, that every maintained
// subsystem glob resolves to a real path, and that the converted skill ships
// intact with its fallback.

const SKILL_DIR = "plugins/compound-engineering/skills/ce-compound-refresh"
const SKILL = `${SKILL_DIR}/SKILL.md`
const WF_DIR = `${SKILL_DIR}/workflows`

async function read(rel: string): Promise<string> {
  return readFile(path.join(process.cwd(), rel), "utf8")
}

// ---------------------------------------------------------------------------
// Build / assembly invariants
// ---------------------------------------------------------------------------

describe("ce-compound-refresh concepts-rebuild workflow assembly", () => {
  test("the merge-module marker appears exactly once (no ambiguous match)", async () => {
    const fanout = await read(`${WF_DIR}/concepts-rebuild-fanout.js`)
    expect((fanout.match(/\/\* __MERGE_MODULE__ \*\//g) || []).length).toBe(1)
  })

  test("module exposes its functions via a strippable trailing export", async () => {
    const mod = await read(`${WF_DIR}/concepts-synthesis.js`)
    const stripped = mod.replace(/\nexport\s*\{[^}]*\};\s*$/, "\n")
    expect(stripped).not.toBe(mod) // the export line matched and was removed
    expect(stripped).not.toContain("export {")
    expect(stripped).toContain("function dedupeTerms")
    expect(stripped).toContain("function clusterAndOrder")
    expect(stripped).toContain("function validateGlossaryDiscipline")
    expect(stripped).toContain("function diffConcepts")
    expect(stripped).toContain("function synthesizeConcepts")
  })

  test("committed generated workflow is up to date with its sources", async () => {
    const committed = await read(GENERATED_PATH)
    const fresh = await assembleConceptsWorkflow()
    // If this fails, run: bun run scripts/build-concepts-workflow.ts
    expect(committed).toBe(fresh)
  })

  test("generated workflow keeps `export const meta` as the first statement", async () => {
    const generated = await read(GENERATED_PATH)
    const codeOnly = generated
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^[ \t]*\/\/.*$/gm, "")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
    expect(codeOnly[0].startsWith("export const meta")).toBe(true)
  })

  test("generated workflow is syntactically valid JavaScript", async () => {
    const generated = await read(GENERATED_PATH)
    const body = generated.replace("export const meta =", "const meta =")
    expect(() =>
      new Function(
        "args",
        "agent",
        "parallel",
        "pipeline",
        "phase",
        "log",
        "budget",
        "workflow",
        `return (async () => { ${body} })`,
      ),
    ).not.toThrow()
  })

  test("generated workflow inlines the deterministic synthesis functions", async () => {
    const generated = await read(GENERATED_PATH)
    expect(generated).toContain("function dedupeTerms")
    expect(generated).toContain("function clusterAndOrder")
    expect(generated).toContain("function validateGlossaryDiscipline")
    expect(generated).toContain("function diffConcepts")
    expect(generated).toContain("function synthesizeConcepts")
  })

  test("workflow meta is a pure literal (no computed values)", async () => {
    const fanout = await read(`${WF_DIR}/concepts-rebuild-fanout.js`)
    const metaBlock = fanout.slice(
      fanout.indexOf("export const meta = {"),
      fanout.indexOf("};", fanout.indexOf("export const meta = {")) + 2,
    )
    expect(metaBlock).not.toMatch(/\$\{/)
    expect(metaBlock).not.toMatch(/\.\.\./)
  })
})

describe("assembleConceptsWorkflow fails closed on malformed sources", () => {
  const WF = "plugins/compound-engineering/skills/ce-compound-refresh/workflows"

  test("throws when the module lacks a strippable trailing export", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "concepts-build-noexport-"))
    try {
      await mkdir(path.join(root, WF), { recursive: true })
      await writeFile(path.join(root, WF, "concepts-synthesis.js"), "function dedupeTerms() {}\n", "utf8")
      await writeFile(
        path.join(root, WF, "concepts-rebuild-fanout.js"),
        "export const meta = {};\n/* __MERGE_MODULE__ */\n",
        "utf8",
      )
      await expect(assembleConceptsWorkflow(root)).rejects.toThrow(/trailing `export/)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("throws when the merge-module marker count is not exactly one", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "concepts-build-marker-"))
    try {
      await mkdir(path.join(root, WF), { recursive: true })
      await writeFile(path.join(root, WF, "concepts-synthesis.js"), "function f() {}\nexport { f };\n", "utf8")
      await writeFile(path.join(root, WF, "concepts-rebuild-fanout.js"), "export const meta = {};\n// no marker\n", "utf8")
      await expect(assembleConceptsWorkflow(root)).rejects.toThrow(/marker must appear exactly once/)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

// ---------------------------------------------------------------------------
// Live-boundary contracts — none reachable below the live boundary, so pinned
// at source level (dynamic-workflow-conversion-live-boundary.md).
// ---------------------------------------------------------------------------

describe("ce-compound-refresh concepts-rebuild live-boundary contracts", () => {
  test("parses args delivered as a JSON string (not just an object)", async () => {
    const generated = await read(GENERATED_PATH)
    expect(generated).toContain('typeof A === "string"')
    expect(generated).toContain("JSON.parse(A)")
  })

  test("logs extractor dispatch failures instead of silently shrinking the rebuild", async () => {
    const generated = await read(GENERATED_PATH)
    // A swallowed dispatch error reads as a subsystem that "contributed no
    // terms," silently shrinking the comprehensive rebuild.
    expect(generated).toMatch(/extract .* failed/)
    // No silent swallow that discards the error.
    expect(generated).not.toContain(".catch(() => null)")
  })

  test("fails closed on a swallowed completeness-critic error (degraded, not silently complete)", async () => {
    const generated = await read(GENERATED_PATH)
    expect(generated).toMatch(/completeness critic failed/)
    expect(generated).toContain("criticFailed")
  })

  test("dispatches schema-only on the default workflow subagent (no bare ce-* agentType)", async () => {
    const fanout = await read(`${WF_DIR}/concepts-rebuild-fanout.js`)
    // KTD6: default workflow subagent, model sonnet, no new ce-* agent. If an
    // agentType were ever added it must be plugin-namespaced (compound-engineering:),
    // never the bare ce-* form (which does not resolve in agent()).
    expect(fanout).toContain("schema: EXTRACT_SCHEMA")
    expect(fanout).toContain("schema: CRITIC_SCHEMA")
    expect(fanout).toContain('model: "sonnet"')
    expect(fanout).not.toMatch(/agentType:\s*["']ce-/)
  })

  test("inline agent() schemas contain no conditional JSON-schema keywords (KTD6)", async () => {
    const fanout = await read(`${WF_DIR}/concepts-rebuild-fanout.js`)
    // Both compact schemas live between EXTRACT_SCHEMA and RUBRIC.
    const schemaBlock = fanout.slice(fanout.indexOf("const EXTRACT_SCHEMA"), fanout.indexOf("const RUBRIC"))
    expect(schemaBlock).not.toContain("allOf")
    expect(schemaBlock).not.toContain("anyOf")
    expect(schemaBlock).not.toContain("oneOf")
    expect(schemaBlock).not.toMatch(/\bif\s*:/)
    expect(schemaBlock).not.toMatch(/\bthen\s*:/)
  })
})

// ---------------------------------------------------------------------------
// Cross-platform portability + converter-copy
// ---------------------------------------------------------------------------

describe("ce-compound-refresh concepts-rebuild cross-platform portability", () => {
  test("skill is not platform-filtered (no ce_platforms restriction)", async () => {
    const { data } = parseFrontmatter(await read(SKILL))
    // Unset means it ships to every target; [claude] would drop it from non-CC.
    expect(data.ce_platforms).toBeUndefined()
  })

  test("guard + fallback survive the Codex content transform", async () => {
    const out = transformContentForCodex(await read(SKILL))
    expect(out).toContain("workflows/concepts-rebuild-fanout.generated.js")
    expect(out).toContain("Workflow tool")
    expect(out).toContain("run the prose rebuild below") // fallback intact
    // The co-located path must not be rewritten into a prompt/skill reference.
    expect(out).not.toContain("/prompts:concepts-rebuild-fanout")
  })

  test("guard + fallback survive the OpenCode content transform", async () => {
    const out = transformSkillContentForOpenCode(await read(SKILL))
    expect(out).toContain("workflows/concepts-rebuild-fanout.generated.js")
    expect(out).toContain("Workflow tool")
    expect(out).toContain("run the prose rebuild below")
  })

  test("scriptPath resolution transfers: the guard reads the generated file and passes its contents as the Workflow script", async () => {
    const content = await read(SKILL)
    expect(content).toContain("Read `workflows/concepts-rebuild-fanout.generated.js`")
    expect(content).toMatch(/`script` set to that file's contents/)
  })
})

// ---------------------------------------------------------------------------
// Prose-fallback parity — the fallback cannot silently diverge from the
// deterministic module, so the SKILL.md names the module and each of its
// synthesis functions verbatim (R9).
// ---------------------------------------------------------------------------

describe("ce-compound-refresh concepts-rebuild prose fallback cites the module verbatim", () => {
  test("each canonical synthesis function name appears in the fallback", async () => {
    const skill = await read(SKILL)
    expect(skill).toContain("dedupeTerms")
    expect(skill).toContain("clusterAndOrder")
    expect(skill).toContain("validateGlossaryDiscipline")
    expect(skill).toContain("diffConcepts")
  })

  test("the fallback names the canonical module as the single source of truth", async () => {
    const skill = await read(SKILL)
    expect(skill).toContain("concepts-synthesis.js")
  })

  test("the completeness-critic criterion is restated in the fallback (R3)", async () => {
    const skill = await read(SKILL)
    expect(skill).toContain("Completeness-critic")
  })
})

// ---------------------------------------------------------------------------
// Subsystem-glob resolution — turn "maintained in SKILL.md" into a verified
// constraint: every glob in the subsystem list resolves to at least one real
// path (a stale glob that matches nothing fails here).
// ---------------------------------------------------------------------------

describe("ce-compound-refresh concepts-rebuild subsystem globs all resolve", () => {
  test("every maintained subsystem glob matches at least one real repo path", async () => {
    const skill = await read(SKILL)
    const start = skill.indexOf("**Subsystems (the fixed fan-out")
    const end = skill.indexOf("#### Prose fallback", start)
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const section = skill.slice(start, end)
    const globs = [...section.matchAll(/`([^`]+)`/g)].map((m) => m[1])
    expect(globs.length).toBeGreaterThanOrEqual(8)
    for (const g of globs) {
      const matches = Array.from(new Glob(g).scanSync({ cwd: process.cwd(), dot: true }))
      expect(matches.length, `subsystem glob '${g}' resolved to no files`).toBeGreaterThan(0)
    }
  })
})

// ---------------------------------------------------------------------------
// Isolated-unit copy carries the workflows/ subdir
// ---------------------------------------------------------------------------

describe("ce-compound-refresh isolated-unit copy carries the concepts-rebuild workflow", () => {
  let dest: string

  beforeAll(async () => {
    dest = await mkdtemp(path.join(tmpdir(), "concepts-rebuild-copy-"))
    await copySkillDir(
      path.join(process.cwd(), SKILL_DIR),
      dest,
      transformContentForCodex, // exercise the same transform a Codex install applies
    )
  })

  afterAll(async () => {
    await rm(dest, { recursive: true, force: true })
  })

  test("copies the committed generated artifact verbatim", async () => {
    const copied = await readFile(path.join(dest, "workflows/concepts-rebuild-fanout.generated.js"), "utf8")
    const source = await read(`${WF_DIR}/concepts-rebuild-fanout.generated.js`)
    expect(copied).toBe(source) // non-markdown files copied untouched
  })

  test("copies the pure deterministic module verbatim", async () => {
    const f = await stat(path.join(dest, "workflows/concepts-synthesis.js"))
    expect(f.isFile()).toBe(true)
  })

  test("the copied SKILL.md keeps the prose fallback self-contained", async () => {
    const skill = await readFile(path.join(dest, "SKILL.md"), "utf8")
    expect(skill).toContain("run the prose rebuild below")
    expect(skill).toContain("concepts-synthesis.js")
  })
})
