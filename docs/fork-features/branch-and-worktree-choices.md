# Branch and worktree choices

Create a workspace from an existing branch or a new one, with shared or separate branch and folder names. Adopt an existing checkout without creating another worktree, preserving its working subdirectory.

When you check out an existing branch, the worktree name defaults to that branch as a folder name (`feature/abc-1` becomes `feature-abc-1`) and follows your branch choice until you type a name. If a folder with that name already exists, creation stops with an error so you can choose another name or select the existing worktree. Hosts without these choices keep the standard New workspace form.

[Feature branch](https://github.com/RyanEwen/paseo-plus-plus/tree/feat/fork-workspace-worktree-options). The guide on `main` describes the integrated behavior.
