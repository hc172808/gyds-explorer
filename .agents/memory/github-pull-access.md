---
name: GitHub pull access
description: Reconnect the workspace GitHub integration when the secure Git proxy rejects Git operations.
---

When `git fetch` or `git pull` against `github.replit.internal` reports that the GitHub connection is disconnected, reconnect or attach the GitHub integration for this Repl and retry. Do not replace the remote URL or ask for raw credentials. After access returns, inspect branch divergence and merge conflicts before finalizing the pull.

**Why:** Replit routes this GitHub remote through its secure proxy, which depends on the workspace's connected GitHub authorization.

**How to apply:** Use this when a Git operation fails with a disconnected-session message from `github.replit.internal`; distinguish an auth failure from ordinary merge conflicts after the fetch succeeds.
