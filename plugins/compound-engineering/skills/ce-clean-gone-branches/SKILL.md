---
name: ce-clean-gone-branches
description: Clean up local branches whose remote tracking branch is gone. Use when the user says "clean up branches", "delete gone branches", "prune local branches", "clean gone", or wants to remove stale local branches that no longer exist on the remote. Also handles removing associated worktrees for branches that have them.
---

# Clean Gone Branches

Delete local branches whose remote tracking branch has been deleted, including any associated worktrees.

## Workflow

### Step 1: Discover gone branches

Run the discovery script to fetch the latest remote state and identify gone branches:

```bash
bash scripts/clean-gone
```

[scripts/clean-gone](./scripts/clean-gone)

The script runs `git fetch --prune` first, parses `git branch -vv` for branches marked `: gone]`, then classifies each. Every surviving branch is printed as `<branch>\t<status>`, where `status` is `merged` or `unmerged` from a squash-aware content check against the default branch. A `gone` remote alone does not prove the work landed, and squash merges rewrite commit SHAs -- so the check matches the branch's combined diff against the default branch by patch identity rather than by ancestry.

If the script outputs `__NONE__`, report that no stale branches were found and stop.

### Step 2: Group by merge status and ask for confirmation

Split the branches by their status column:

- **merged** -- the branch's content is already in the default branch (including via squash merge). Safe to delete.
- **unmerged** -- no equivalent of the branch's content was found in the default branch. Deleting permanently discards those commits.

Show both groups, kept visually distinct, and omit a group when it is empty:

```
These local branches have no remote (deleted upstream):

Already merged into the default branch -- safe to delete:
  - docs/old-thing
  - bugfix/resolved-issue

⚠ NOT merged -- deleting permanently loses these commits:
  - experiment/abandoned
```

Wait for the user's answer using the platform's blocking question tool: `AskUserQuestion` in Claude Code (call `ToolSearch` with `select:AskUserQuestion` first if its schema isn't loaded), `request_user_input` in Codex, `ask_user` in Gemini, `ask_user` in Pi (requires the `pi-ask-user` extension). Fall back to presenting the options in chat only when no blocking tool exists in the harness or the call errors (e.g., Codex edit modes) -- not because a schema load is required. Never silently skip the question.

Frame the question by what is at stake:

- When every branch is merged: offer "Delete all N branches" and "Cancel".
- When any branch is unmerged: offer "Delete only the merged branches", "Delete all, including unmerged (loses commits)", and "Cancel". Default toward keeping unmerged work -- never fold unmerged branches into a blanket yes.

Decisions are at the group level (merged set vs unmerged set), not per branch.

### Step 3: Delete confirmed branches

Delete each branch in the confirmed set. For each branch:

1. Check if it has an associated worktree (`git worktree list | grep "\\[$branch\\]"`)
2. If a worktree exists and is not the main repo root, remove it first: `git worktree remove --force "$worktree_path"`
3. Delete the branch: `git branch -D "$branch"`

Use `-D` (force), not `-d`: a squash-merged branch is not an ancestor of the default branch, so `-d`'s ancestry check would refuse it even though its content is fully merged.

Report results as you go:

```
Removed worktree: .worktrees/feature/old-thing
Deleted branch: feature/old-thing
Deleted branch: bugfix/resolved-issue
Deleted branch: experiment/abandoned

Cleaned up 3 branches.
```

If the user declines, acknowledge and stop without deleting anything.
