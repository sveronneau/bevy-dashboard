---
name: bevy-verify-and-pr
description: >-
  Verifies the Bevy Community Manager dashboard with lint, typecheck, tests,
  Modern Web Guidance scanning, documentation parity checks, hygiene checks,
  and safe GitHub PR updates or creation. Use when asked to run MWG tests,
  lint up, clean up, commit, push, align docs, or open/update a PR.
---

# Bevy Verify, Doc-Sync & PR Workflow

## Steps

1. **Run automated checks and Modern Web Guidance scan**
   - Run `npm run lint` (`node scripts/lint.mjs`) — must exit `0`.
   - Run `npm run typecheck` (`tsc --noEmit`) — must exit `0`.
   - Run `npm test` (runs `npm run build` + `postbuild` + `node scripts/run-tests.mjs`) — all tests must pass (`0` failed).
   - Run `npx -y modern-web-guidance@latest legacy-scan src/web/public --json` (unsandboxed if network is required on Windows).
     - Confirm **0 actionable findings**.
     - Note: `autofill-sign-in-form` hits on `#gate-organizer-session` and `#cfg-organizer-session` (`type="password" autocomplete="off"`) are expected and match MWG's `dropWhen` exception for external service tokens/cookies.

2. **Audit documentation parity**
   - Confirm recent changes to endpoints (`src/web/server.ts`), dialogs/controls (`src/web/public/index.html`), `sessionStorage` keys (`src/web/public/app.js`), or HTML report SVG classes (`src/reporting/formatters.ts`) are accurately reflected in:
     - `README.md` (Dashboard Highlights, HTTP API Endpoints table, MWG Invariants)
     - `docs/ARCHITECTURE.md` (CSRF route list, Login-CSRF notes, route table, reporting pipeline)
     - `docs/WEB_UI.md` (sequential section numbering, complete `sessionStorage` key count & table, onboarding gate & tab walkthroughs)
     - `docs/UI_UX_REVIEW.md` (accurate status reference)

3. **Run repository hygiene & working-tree audit**
   - Verify `git status --short --branch` excludes `bevy-manager.config.json`, temporary logs, or unrelated untracked files.
   - Scan modified/new tracked files to verify zero Windows/macOS personal paths, GitHub tokens, or API keys exist.

4. **Check PR state before committing, pushing, or opening a PR**
   - Run `gh pr list --state all --limit 10` (or `gh pr view <num> --json state,url,headRefName`).
   - **If the current branch's PR is `OPEN`**: stage the intended files, commit, `git push`, and update the PR description (`gh pr edit <num> --body-file ...`) if scope grew.
   - **If the previous PR is already `MERGED` or `CLOSED`**: run `git fetch origin`, create a **new** branch from `origin/main` (`git checkout -b <branch> origin/main`), stage & commit, push with `git push -u origin <branch>`, and create a new PR with `gh pr create --base main`.
   - On Windows, run `git add`, `git commit`, `git push`, `git checkout`, and `gh` commands unsandboxed if `.git/index.lock` or network access is blocked in the sandbox.

5. **Report exact verification results**
   - Summarize the branch, commit SHA, PR URL, exact test count, MWG finding breakdown, and hygiene result.
