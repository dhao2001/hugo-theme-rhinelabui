---
name: write-git-commit-message
description: Draft a directly copyable Conventional Commit message by inspecting only the staged Git changes. Use when the user asks for a commit message for the current index; do not use unstaged or untracked changes as evidence.
---

# Write Git Commit Message

Draft one accurate, concise commit message from the Git index. Do not stage files, edit files, or create the commit.

## Inspect only staged changes

1. Read the applicable `AGENTS.md` files and follow their commit-message rules.
2. Check whether the index contains changes with `git --no-pager diff --cached --quiet`.
3. Get a compact overview with `git --no-pager diff --cached --name-status`, `git --no-pager diff --cached --stat`, and, when useful, `git --no-pager diff --cached --summary`.
4. Review the relevant staged patches with `git --no-pager diff --cached --find-renames --find-copies -- <paths>`. For a large change, inspect representative files and expand only where needed to understand the behavior and intent.
5. If exact indexed file content is needed, read it with `git --no-pager show :<path>`. Use `git --no-pager show HEAD:<path>` for the previous tracked version when necessary.

Treat the index as the only source of change evidence. Do not use `git status`, plain `git diff`, `git diff HEAD`, or working-tree file contents to infer the commit, because they can expose unstaged or untracked work. Repository instructions may be read independently as formatting guidance.

For an active merge, merge metadata may be inspected only to identify the source branch for the commit scope. Continue using the index as the sole evidence for claims about the integrated changes.

If there are no staged changes, say so briefly and do not invent a commit message.

## Compose the message

- Follow the Conventional Commits format required by the applicable `AGENTS.md`: `<type>[optional scope][optional !]: <description title>`, followed by one blank line and the body.
- Choose the most accurate permitted type and a scope only when it adds useful precision. Use `!` only when the staged change demonstrates a breaking API or behavior change.
- For an active merge commit, use `merge` as the type, put the source branch in the scope, and describe the integrated outcome in the title: `merge(<source-branch>): <integrated outcome>`. Never use `merge` for an ordinary commit.
- Summarize the resulting behavior and intent concisely. Do not enumerate files, symbols, code mechanics, or patch details.
- Use the fewest useful body bullets. One bullet is sufficient when it accurately covers the change; group closely related changes into one bullet.
- Start every body bullet with an accurate typed prefix such as `feat:`, `fix:`, `test:`, `docs:`, `refactor:`, or `build:` as allowed by the repository instructions.
- Never produce more than eight body bullets unless the staged change is an exceptionally large refactor and the user explicitly approves a longer message.
- Mention tests, documentation, or build changes only when they are staged and materially help explain the commit.
- Do not speculate beyond evidence in the staged patch.

Return exactly one commit message in a plain-text fenced block, with no analysis or alternative versions, so the user can copy it directly.
