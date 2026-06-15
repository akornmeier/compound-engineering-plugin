import { describe, expect, test } from "bun:test"
import { promises as fs } from "fs"
import os from "os"
import path from "path"

const cleanGone = path.join(
  import.meta.dir,
  "..",
  "..",
  "plugins",
  "compound-engineering",
  "skills",
  "ce-clean-gone-branches",
  "scripts",
  "clean-gone",
)

const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
}

// Env with no committer identity available: drop the GIT_* identity vars and
// point global/system config at /dev/null so a developer's ~/.gitconfig cannot
// leak an identity in. Combined with `user.useConfigOnly=true` on the repo
// (set in setup), this forces `git commit-tree` to have no identity unless the
// script supplies one -- exercising the fallback identity in `is_merged`.
const noIdentityEnv: Record<string, string> = {}
for (const [key, value] of Object.entries(process.env)) {
  if (value !== undefined) noIdentityEnv[key] = value
}
delete noIdentityEnv.GIT_AUTHOR_NAME
delete noIdentityEnv.GIT_AUTHOR_EMAIL
delete noIdentityEnv.GIT_COMMITTER_NAME
delete noIdentityEnv.GIT_COMMITTER_EMAIL
noIdentityEnv.GIT_CONFIG_GLOBAL = "/dev/null"
noIdentityEnv.GIT_CONFIG_SYSTEM = "/dev/null"

type RunResult = {
  exitCode: number
  stdout: string
  stderr: string
}

async function run(
  cmd: string[],
  cwd: string,
  env: Record<string, string> = gitEnv,
): Promise<RunResult> {
  const proc = Bun.spawn(cmd, { cwd, env, stderr: "pipe", stdout: "pipe" })
  const [exitCode, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ])
  return { exitCode, stdout, stderr }
}

async function git(args: string[], cwd: string): Promise<void> {
  const result = await run(["git", ...args], cwd)
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed in ${cwd}:\n${result.stderr}`)
  }
}

function parseStatus(stdout: string): Record<string, string> {
  const statuses: Record<string, string> = {}
  for (const line of stdout.trim().split("\n")) {
    if (!line) continue
    const [branch, status] = line.split("\t")
    if (branch) statuses[branch] = status ?? ""
  }
  return statuses
}

// Build a clone whose origin has two deleted ("gone") branches:
//   feature-merged    -- its combined diff was replayed onto main as one
//                        commit, mimicking a squash merge
//   feature-divergent -- never integrated into main
async function setupGoneBranches(): Promise<string> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "ce-clean-gone-"))
  const remote = path.join(tmp, "remote.git")
  const work = path.join(tmp, "work")

  await git(["init", "--bare", "-b", "main", remote], tmp)
  await git(["clone", remote, work], tmp)
  // Force config-only identity so the no-identity test is meaningful: env vars
  // still satisfy commits during setup, but auto-detection is disabled.
  await git(["config", "user.useConfigOnly", "true"], work)

  await fs.writeFile(path.join(work, "base.txt"), "base\n")
  await git(["add", "base.txt"], work)
  await git(["commit", "-m", "base"], work)
  await git(["push", "origin", "main"], work)

  // Squash-merged branch: commit on a feature branch, then replay the same net
  // change onto main as a single commit and delete the remote branch.
  await git(["checkout", "-b", "feature-merged"], work)
  await fs.writeFile(path.join(work, "feature.txt"), "feature\n")
  await git(["add", "feature.txt"], work)
  await git(["commit", "-m", "feature work"], work)
  await git(["push", "-u", "origin", "feature-merged"], work)

  await git(["checkout", "main"], work)
  await fs.writeFile(path.join(work, "feature.txt"), "feature\n")
  await git(["add", "feature.txt"], work)
  await git(["commit", "-m", "squash: feature work"], work)
  await git(["push", "origin", "main"], work)
  await git(["push", "origin", "--delete", "feature-merged"], work)

  // Divergent branch: real unique work that never lands on main.
  await git(["checkout", "-b", "feature-divergent", "main"], work)
  await fs.writeFile(path.join(work, "divergent.txt"), "divergent\n")
  await git(["add", "divergent.txt"], work)
  await git(["commit", "-m", "divergent work"], work)
  await git(["push", "-u", "origin", "feature-divergent"], work)
  await git(["push", "origin", "--delete", "feature-divergent"], work)

  await git(["checkout", "main"], work)
  return work
}

describe("clean-gone", () => {
  test("classifies a squash-merged gone branch as merged and a divergent one as unmerged", async () => {
    const work = await setupGoneBranches()
    const result = await run(["bash", cleanGone], work)
    expect(result.exitCode).toBe(0)

    const statuses = parseStatus(result.stdout)
    expect(statuses["feature-merged"]).toBe("merged")
    expect(statuses["feature-divergent"]).toBe("unmerged")
  })

  test("classifies correctly when no git identity is configured", async () => {
    const work = await setupGoneBranches()
    // Without the fallback identity in is_merged, `git commit-tree` fails here
    // and feature-merged would be downgraded to "unmerged". Assert it is still
    // detected as merged.
    const result = await run(["bash", cleanGone], work, noIdentityEnv)
    expect(result.exitCode).toBe(0)

    const statuses = parseStatus(result.stdout)
    expect(statuses["feature-merged"]).toBe("merged")
    expect(statuses["feature-divergent"]).toBe("unmerged")
  })

  test("emits __NONE__ when there are no gone branches", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "ce-clean-gone-none-"))
    const remote = path.join(tmp, "remote.git")
    const work = path.join(tmp, "work")
    await git(["init", "--bare", "-b", "main", remote], tmp)
    await git(["clone", remote, work], tmp)
    await fs.writeFile(path.join(work, "base.txt"), "base\n")
    await git(["add", "base.txt"], work)
    await git(["commit", "-m", "base"], work)
    await git(["push", "origin", "main"], work)

    const result = await run(["bash", cleanGone], work)
    expect(result.exitCode).toBe(0)
    expect(result.stdout.trim()).toBe("__NONE__")
  })
})
