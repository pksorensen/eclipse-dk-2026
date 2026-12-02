# Agent instructions

## Landing changes

Decided by Poul on 2026-11-27: commit and push directly to `main`. A push to
`main` auto-deploys the site through Coolify, so the push *is* the production
release: run `npm run typecheck` and `npm run build` first, and land from a
detached worktree when the shared checkout holds someone else's edits.
