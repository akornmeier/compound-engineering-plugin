# `ce-clean-gone-branches`

> Delete local branches whose remote tracking branch has been deleted, including any associated worktrees.

`ce-clean-gone-branches` is the **branch-hygiene** skill. After PRs merge upstream, the remote tracking branches go away — but the local branches stick around indefinitely, cluttering `git branch` and inflating `git fetch` time. This skill discovers those orphaned local branches via `git fetch --prune` + `git branch -vv` parsing, classifies each as merged or unmerged with a squash-aware content check, presents the list grouped by merge status, asks for confirmation, then deletes them — including any associated worktrees.

A simple, high-frequency utility. Run it whenever your branch list feels noisy.

---

## TL;DR

| Question | Answer |
|----------|--------|
| What does it do? | Discovers local branches whose remote tracking branch is `: gone]`, then deletes them on confirmation (worktrees first, then branches) |
| When to use it | "Clean up branches", "delete gone branches", "prune local branches" — periodic branch-list hygiene |
| What it produces | Removed worktrees, deleted local branches; nothing committed |
| Scope | Group-level decision (merged set vs unmerged set) — no per-branch picking |

---

## The Problem

After PRs merge, local branches accumulate:

- **`git branch` becomes noisy** — 30+ local branches, most representing already-shipped work
- **`git fetch` and tab-completion get slower** — more refs to enumerate
- **Worktrees orphan** — worktrees attached to long-merged branches keep their disk space and tooling overhead
- **Manual cleanup is tedious** — `git branch -vv | grep gone` then `git branch -D` for each one, with worktree handling layered on top
- **Auto-generated worktree names** like `worktree-jolly-beaming-raven` make it unclear which orphans belong to what

## The Solution

`ce-clean-gone-branches` runs cleanup in three stages:

- **Discovery & classification** — `git fetch --prune` to refresh remote state, parse `git branch -vv` for `: gone]` markers, then classify each branch as merged or unmerged via a squash-aware content check
- **Confirmation** — show the list grouped by merge status; a `gone` remote alone does not prove the work landed, so unmerged branches are gated separately from the safe set (no per-branch picking)
- **Deletion** — for each confirmed branch, remove its worktree first if one exists, then `git branch -D`

Grouping by merge status keeps the common case fast — when everything is merged, it's still one yes — while protecting genuinely unmerged work from a blanket yes.

---

## What Makes It Novel

### 1. Discovery via `git fetch --prune` + `: gone]` parsing

The skill runs `git fetch --prune` first to refresh local knowledge of remote state, then parses `git branch -vv` for branches whose tracking branch shows `: gone]` — the canonical signal that the remote branch was deleted. Without the prune, local refs would still believe stale remote branches exist; the skill never relies on the user having pruned recently.

### 2. Worktree-aware cleanup

For each branch slated for deletion, the skill checks `git worktree list` for an associated worktree. If one exists and isn't the main repo root, it's removed first via `git worktree remove --force` before the branch itself is deleted. This avoids the "cannot delete branch — checked out in worktree" error that bare `git branch -D` would hit.

### 3. Squash-aware merge-safety classification

A `gone` remote means the upstream branch was deleted — usually after a merge, but not always, and the local branch may also carry commits made after the PR merged. So the skill verifies content rather than trusting the `gone` marker alone. For each branch it synthesizes the branch's combined diff as a single commit atop the merge-base, then patch-id matches it against the default branch with `git cherry`.

This is **squash-aware**, which the naive checks are not: a squash merge collapses the branch into one new commit with a different SHA, so `git branch -d`, `git branch --merged`, and a raw `git cherry` all report a squash-merged branch as unmerged. The synthetic-commit technique reconstructs the same combined diff the squash produced, so its patch-id matches and the branch classifies as **merged**. Branches with no patch-equivalent in the default branch classify as **unmerged** — and any failure falls to unmerged, the safe default for a deletion tool.

The confirmation is then group-level: merged branches are presented as safe, unmerged branches are gated separately, and the skill never folds unmerged work into a blanket yes. It still **doesn't** offer per-branch multi-select — the decision is merged-set vs unmerged-set, not branch-by-branch.

### 4. Reports as it goes

While deleting, the skill prints each action — "Removed worktree: ...", "Deleted branch: ..." — so the user sees progress in real time. Final summary names the count.

---

## Quick Example

You haven't cleaned local branches in a while. You invoke `/ce-clean-gone-branches`.

The skill runs `bash scripts/clean-gone`, which fetches with prune, parses `git branch -vv`, and classifies each branch. Output: 5 gone branches, 4 already merged and 1 with commits not in the default branch.

```text
These local branches have no remote (deleted upstream):

Already merged into the default branch -- safe to delete:
  - feat/notification-mute
  - fix/auth-redirect
  - refactor/extract-service
  - chore/upgrade-deps

⚠ NOT merged -- deleting permanently loses these commits:
  - experiment/new-clustering

Delete only the merged branches, delete all (including unmerged), or cancel?
```

You choose "delete only the merged branches". The skill processes each:

- `feat/notification-mute` has a worktree at `.worktrees/feat-notification-mute`. Remove worktree first: ✓. Delete branch: ✓.
- `fix/auth-redirect` no worktree. Delete branch: ✓.
- ...

`experiment/new-clustering` is kept — it wasn't in the set you confirmed.

Final summary:

```text
Removed worktree: .worktrees/feat-notification-mute
Deleted branch: feat/notification-mute
Deleted branch: fix/auth-redirect
Deleted branch: refactor/extract-service
Deleted branch: chore/upgrade-deps

Cleaned up 4 branches. Kept 1 unmerged: experiment/new-clustering.
```

---

## When to Reach For It

Reach for `ce-clean-gone-branches` when:

- Your `git branch` list is getting noisy after several PRs have merged
- You're noticing worktrees lingering for branches you no longer remember
- It's been a while since you cleaned up; periodic hygiene is overdue

Skip `ce-clean-gone-branches` when:

- You want to delete only specific branches → `git branch -D <name>` directly
- You want to keep a local branch even though remote is gone → decline the prompt
- You're not on a working copy with a remote configured → the skill needs a remote to compare against

---

## Use as Part of the Workflow

`ce-clean-gone-branches` is mostly standalone — it doesn't sit inside the chain. It's invoked when:

- Several PRs have merged and the user wants to tidy local state
- Worktree creation is failing because of orphaned worktrees on dead branches
- The user is preparing to start a new line of work and wants a clean slate

---

## Use Standalone

Direct invocation with no arguments:

- `/ce-clean-gone-branches`

The skill discovers, classifies, asks, and deletes. No flags — the decision is group-level (merged set vs unmerged set): one yes when everything is merged, or a choice that gates unmerged branches separately when any exist.

---

## Reference

| Step | Action |
|------|--------|
| 1 | Run `bash scripts/clean-gone` (fetches with prune, parses for `: gone]`, classifies each as `merged`/`unmerged`) |
| 2 | Present the list grouped by merge status; gate the unmerged set separately from the safe set |
| 3 | For each confirmed branch: remove worktree if present, then `git branch -D` |
| 4 | Report results as deletions happen; final summary with count and any kept unmerged branches |

If the script outputs `__NONE__`, the skill reports that no stale branches were found and stops.

---

## FAQ

**What's a "gone" branch?**
A local branch whose remote tracking branch was deleted upstream (typically because the PR merged and GitHub deleted the source branch). `git branch -vv` shows `: gone]` next to such branches.

**Why group by merge status instead of per-branch picking?**
The decision that matters for safety is merged-vs-unmerged, not branch-by-branch. Grouping surfaces that distinction (and gates unmerged work) while keeping the common all-merged case to a single yes. A full per-branch multi-select adds friction for a high-frequency task. If you need surgical control, decline and use `git branch -D <name>` for specific branches.

**How does it know a branch is "merged" if its commits aren't in the default branch?**
Squash merges replace a branch's commits with one new commit, so ancestry checks (`git branch -d`, `--merged`) and a raw `git cherry` all see the branch as unmerged. The skill instead reconstructs the branch's combined diff as a single commit on the merge-base and patch-id matches it against the default branch — so squash-merged branches are correctly recognized as merged. Anything it can't match falls to "unmerged" so work is never dropped silently.

**Why does it remove the worktree before deleting the branch?**
Because `git branch -D` on a checked-out branch (in a worktree) fails. The skill removes the worktree first to avoid that error.

**What if a worktree has uncommitted changes?**
`--force` is used on `git worktree remove`, so uncommitted changes are discarded. If the branch has been "gone" (merged remotely and deleted), you almost certainly don't want lingering uncommitted changes there. If you do, decline the prompt and handle that worktree manually first.

**What if the script fails or returns no branches?**
If no gone branches exist, the skill stops cleanly and reports "no stale branches found." If the script itself errors, the skill surfaces the error.

---

## See Also

- [`/ce-worktree`](./ce-worktree.md) — sibling skill for worktree creation; this skill cleans up after worktrees become orphaned
