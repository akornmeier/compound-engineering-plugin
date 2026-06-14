---
title: "gh pr merge --delete-branch fails the local delete while a worktree still pins the branch"
date: 2026-06-14
category: integration-issues
module: ce-learning-sweep / stage-captures
problem_type: integration_issue
component: tooling
symptoms:
  - "stage-captures merge reports awaiting_attention even though the PR actually merged on the remote"
  - "gh pr merge --squash --delete-branch exits non-zero after the squash-merge already succeeded"
  - "\"cannot delete branch 'learning-capture/...' used by worktree at '.../staging-worktree'\""
root_cause: logic_error
resolution_type: code_fix
severity: medium
tags:
  - gh-cli
  - git-worktree
  - delete-branch
  - merge-path
  - ce-learning-sweep
  - silent-failure
  - ordering
---

# gh pr merge --delete-branch fails the local delete while a worktree still pins the branch

## Problem

`stage-captures.py merge` runs `gh pr merge --squash --delete-branch` while the staging worktree it validated in is still present. `--delete-branch` deletes the local branch as well as the remote one, and the local delete fails because the worktree still has that branch checked out — so a fully successful remote merge is misreported as `awaiting_attention`.

## Symptoms

- A `ce-learning-sweep` capture run ends with `status: awaiting_attention` and a `detail` about a failed local branch delete, yet `gh pr view <n>` shows the PR `MERGED`.
- The failing command is `gh pr merge <n> --squash --delete-branch`; its stderr reads `cannot delete branch 'learning-capture/...' used by worktree at '.../staging-worktree'`.

## What Didn't Work

The `awaiting_attention` status implies the *merge* needs human attention (red checks, a merge conflict, branch protection). Looking there is a dead end: the merge itself succeeded. The status conflated "the merge failed" with "a post-merge local cleanup step failed," which sent diagnosis to the wrong place.

## Solution

Tear the worktree down **before** calling `gh pr merge --delete-branch`, not after. Validation and the checks watch run against the worktree earlier in `cmd_merge`, so by the time the merge runs the worktree is no longer needed:

```python
# Teardown the staging worktree BEFORE merging. `gh pr merge --delete-branch`
# deletes the LOCAL branch too, and that local delete fails while the worktree
# still pins the branch — turning a SUCCESSFUL remote merge into a non-zero gh
# exit, misreported below as awaiting_attention.
if wt_dir.exists():
    run_cmd(["git", "worktree", "remove", "--force", str(wt_dir)])

# Merge.
merge_proc = run_cmd(
    ["gh", "pr", "merge", str(pr_number), "--squash", "--delete-branch"]
)
```

## Why This Works

A git branch checked out in any worktree (including a linked one) cannot be deleted until that worktree is removed — `git branch -D`, and therefore `gh pr merge --delete-branch`'s local-delete step, refuses. Removing the worktree first unpins the branch, so the same `--delete-branch` call cleans up both refs and `gh` exits zero. Nothing about the remote merge changes; only the ordering of the local cleanup relative to the remote operation does.

## Prevention

- When a command both performs a remote action and cleans up a local branch (notably `gh pr merge --delete-branch`), remove any worktree pinning that branch first. Order local-ref cleanup after worktree teardown, never before.
- Keep a status vocabulary honest about *which* step failed: a post-merge cleanup failure is not the same cause family as a merge failure, and collapsing them into one status (`awaiting_attention`) sends a successful capture to manual review and misdirects diagnosis. (See `one-status-per-cause-family-in-script-envelopes.md`.)
- Regression test: the fake `gh` shim must emulate `--delete-branch`'s *local* delete failing while a worktree pins the branch — a shim that always exits 0 hides this entire class. With the faithful shim, every green-merge test fails on the buggy ordering and passes once teardown precedes merge (`tests/learning-sweep-staging.test.ts`).

## Related Issues

- [gh-pr-checks-timeout-flag-silent-degradation.md](gh-pr-checks-timeout-flag-silent-degradation.md) — sibling `gh`-CLI-surprise in the same `stage-captures` merge path (an invalid flag silently degraded every merge)
- [github-actions-head-ref-misleads-branch-gate.md](github-actions-head-ref-misleads-branch-gate.md) — sibling environment-surprise in the same module (an env var pointed the validator at the wrong branch)
- [../skill-design/one-status-per-cause-family-in-script-envelopes.md](../skill-design/one-status-per-cause-family-in-script-envelopes.md) — the status-vocabulary rule this bug violated by conflating a cleanup failure with a merge failure
- Discovered while capturing learnings from PR #29 (the `merge` step of PR #31's own capture run hit this).
