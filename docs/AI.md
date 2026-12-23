# AI-assisted development

How AI agents built and maintain this repository, how to work with them, and the lessons worth carrying into the next iteration. Agent instructions themselves live in [AGENTS.md](../AGENTS.md) (the single source; `CLAUDE.md` imports it).

## History

| When               | What                                                                                                                                                                                                                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-10-13         | Old portfolio cleared (`3637e7b`). The product and engineering spec ([archive/SPEC.md](./archive/SPEC.md)) was written as one implementation prompt for **Cursor, Agent mode, Claude Opus 5.5**, with a short kickoff ("read the spec, execute Phase 0, wait for my go").            |
| 2026-10-13         | **Phase 0** produced the first decision log (versions, caching, CSP, spec contradictions, risks). Later phases appended decisions in the same _context → decision → consequence_ format.                                                                                             |
| 2026-10-13 → 11-01 | **Phases 1–9** (foundation, data layer, public pages, tech cloud, window manager, terminal, auth, admin, hardening), each ending with a verification gate and a commit. Commits from 10-13 to 10-22 carry `Co-authored-by: Cursor` (14); the 10-26 → 10-28 commits carry no trailer. |
| 2026-11-01 → 11-02 | Hardening, accessibility and CI work, with `Co-Authored-By: Claude Opus 5.5` trailers (17 commits).                                                                                                                                                                                  |
| 2026-11-02 → 11-03 | Owner-driven polish (hero, header, tech cloud), analytics, auth fixes, dependency and CI work in **Claude Code** with `Co-Authored-By: Claude Sonnet 5.5` (32 commits). Next's dev server added the Next block to `AGENTS.md`.                                                       |
| 2026-11-03         | Manual **Claude PR review** workflow added to GitHub Actions.                                                                                                                                                                                                                        |
| 2026-11-12         | Claude workflows reworked: label-triggered issue → plan → PR pipeline, automatic labeled PR review (D78).                                                                                                                                                                            |
| 2026-11-04         | Documentation reorganized: `.cursor/rules/*` merged into `AGENTS.md`, `CLAUDE.md` added, `SPEC.md` archived, `DECISIONS.md` condensed, setup and usage guides rewritten.                                                                                                             |
| 2026-11-16         | Agent labels renamed to lowercase `@claude*` names and matched case-insensitively (#99, D79).                                                                                                                                                                                        |

Commit trailers are the audit trail for which tool wrote what: `git log --format='%h %s%n%b' | grep -iE 'co-authored'`.

## How agents are expected to work here

1. **Read first.** [AGENTS.md](../AGENTS.md) → [DECISIONS.md](./DECISIONS.md) for the area you touch → [ARCHITECTURE.md](./ARCHITECTURE.md). For any Next.js API, read `node_modules/next/dist/docs/` (the installed version postdates most training data; `middleware.ts`, single-arg `revalidateTag` and `unstable_cache` are deprecated; this repo uses `proxy.ts`, `updateTag`, root params).
2. **Verify, don't assume.** Run the gates in AGENTS.md; for UI/interaction work run the dev server and drive it with Playwright (screenshots at 375, 768, 1440 px). Never claim something works without having run it.
3. **Decide and document instead of asking**, unless truly blocked. Record non-obvious choices as the next `D<n>` under the right topic in DECISIONS.md; mark replaced ones superseded rather than deleting them.
4. **The owner's request beats the spec** (D37–D48, D67 all came from that). Record the override as a new decision and update the docs it touches.
5. **Small, conventional commits** (`feat(scope):`, `fix(scope):`, `docs:`, `ci:`…); never commit secrets or `.env*`; keep the Next-generated block in `AGENTS.md` (the dev server re-adds it).
6. **Docs are part of the change.** A behavior change updates the guide that describes it in the same commit (see the map in the README).

## Claude workflows (D78)

Both run `anthropics/claude-code-action` (floating `@v1` tag: always the latest v1 release, by owner choice) and authenticate with the Claude subscription.

**One-time setup**

1. Install the [Claude GitHub App](https://github.com/apps/claude) on this repository (it authors Claude's PRs and comments, and its token is what lets a Claude PR trigger the review).
2. Locally run `claude setup-token` and copy the token it prints.
3. GitHub → repository → Settings → Secrets and variables → Actions → New repository secret: `CLAUDE_CODE_OAUTH_TOKEN`.
4. Create the `@claude` and `@claude:next` labels (the workflows also create `@claude`, `@claude:needs-input`, `@claude:planned` and `@claude:blocked` on first use; create `@claude:next` yourself). Label names are all lowercase with the `@` prefix; the workflows match them case-insensitively.

Usage counts against the Claude subscription tied to the token. Rotate it like any secret (re-run `claude setup-token`, replace the repository secret).

### Issue to PR (`claude-issue.yml`)

1. The owner adds **one** trigger label to an issue: `@claude` (work on `main`: quick changes, improvements, hot-fixes) or `@claude:next` (work on `next`: bigger changes and manual testing). With both, `@claude:next` wins. The **planner** (Opus) reads the issue, the thread, `AGENTS.md` and the code. If a decision is genuinely the owner's, it posts numbered questions mentioning him, labels the issue `@claude:needs-input` and stops.
2. The owner answers **in one comment**; that comment re-runs the same workflow and the planner resumes with the whole thread. Comments are ignored once the issue is no longer `@claude:needs-input`.
3. With nothing open, the planner posts the plan as an issue comment (`<!-- claude:plan -->`, label `@claude:planned`); line 2 of that comment is `<!-- claude:plan-meta {"slug":"…","base":"…"} -->`, which a retry reads to reuse the branch name (D98). The **implementer** (Sonnet, job `implement`) builds it from that exact comment (the latest one posted by `github-actions[bot]`; its URL is passed to the implementer) on `claude/issue-<n>-<slug>` (cut from the base branch the label chose), loops on the gates and commits (hooks stay on).
4. The `implement` job itself re-runs the gates (`lint`, `typecheck`, `test`, `i18n:check`, `icons:audit`, `build`, `check:bundle`, `check:seo`), puts the results in the PR body and uploads a hand-off artifact `claude-issue-<n>-handoff` (7 days: the commits as a git bundle, the PR body, the gates report and the PR data). The separate `publish` job downloads it, restores the branch, and a short Claude step pushes and opens the PR against that same base branch (`main` or `next`) with the App token: author `claude[bot]`, assignee the owner, label `@claude` (always, even for `@claude:next`, so the review runs) plus fitting existing labels, `Closes #<n>`. Any failing gate → draft PR.

**Blocked issues (D92).** Before planning, the `gate` job reads the issue's `blocked_by` dependencies. With any blocker not closed as **completed** it labels the issue `@claude:blocked`, comments once and stops; `not planned` and `duplicate` closures don't release, so remove the dependency instead. Blockers worked on `next` stay open until closed by hand. Removing `@claude:blocked` manually does nothing. Issues released together run in parallel on separate branches. When the gate parks an issue it also removes `@claude:planned` and `@claude:needs-input`, because a restart is from scratch; if a removal fails, the gate job fails so the stuck state is visible, and re-running it finishes the job.

**Idempotent release (D95).** A dispatch made by `claude-unblock.yml` (actor `github-actions[bot]`) is skipped by the gate, with a notice in the run log, when the issue already has `@claude:planned` or `@claude:needs-input`, or has an open PR (branch `claude/issue-<n>-*` or a body with `Closes #<n>`). Runs started by the owner are never skipped: re-adding the label, commenting, "Run workflow" on `claude-issue.yml` and re-running a run all work as before. If the skip is wrong, use "Run workflow" with the issue number.

**Bot actors (D94).** The three `claude-code-action` steps set `allowed_bots: "github-actions[bot],coderabbitai[bot]"`. Unblock dispatches run as `github-actions[bot]`, and without the entry the action fails with "Workflow initiated by non-human actor". CodeRabbit is listed at the owner's request, but in `claude-issue.yml` it has no effect today: the gate lets only the owner start `issues` and `issue_comment` runs, so a CodeRabbit-initiated issue run is still skipped until that gate is widened (an explicit owner decision). In `claude-review.yml` the entry is effective. `'*'` is never used, and the job gates still decide who may start a run.

**Restarting (D98).** "Run workflow" on `claude-issue.yml` takes an issue number and a `phase`; none of these runs is ever skipped by D95. Only the owner's label, comments and manual runs trigger it, plus the unblock dispatch, and the unblock sweep never passes a phase, so it always runs `full`.

- `full` (the default): plan, then implement and publish. The same as removing and re-adding the trigger label.
- `plan`: the gate and the planner only. The plan comment says implementation was not started, and `implement` and `publish` do not run. If the planner asks questions, your answer resumes as `plan` too (the questions comment records it); a release by the unblock sweep always restarts as `full`.
- `implement`: no planner. It builds from the latest plan comment of `github-actions[bot]` (the implementer reads exactly that comment), on the branch named in that comment's plan-meta line. It refuses, with a comment on the issue and a failed run, when the issue is `@claude:needs-input`, there is no plan, the plan has no plan-meta line (posted before D98: run `plan` first), the plan was written for another base branch than the label now selects, or the bot posted questions or a blocked notice after the plan.
- A failed push or PR: **Re-run failed jobs** on the run. Only `publish` runs again, from the artifact, for 7 days. It pushes with a lease on the branch head that `implement` saw, so it never overwrites a branch that a newer implementation or a manual push changed since: it fails instead (the PR check names the head it found), and `phase: implement` is then the way forward, as it is once the artifact has expired. An existing PR for the branch gets its draft state synced with the gates (failing gates → draft, passing → ready). If `implement` itself failed, run `phase: implement` too.

### Unblock (`claude-unblock.yml`)

Runs when an issue closes as completed, every 30 minutes (catches dependency edits, which emit no event) and manually. Each run sweeps every open `@claude:blocked` issue: if all blockers are completed it re-reads the issue, removes `@claude:blocked` and then starts `claude-issue.yml` with `workflow_dispatch` (input `issue`) (D95). A failed dispatch puts the label back, and the gate puts it back if its own run fails (its check step times out after 3 minutes, which counts as a failure), so a later sweep retries. The restore step also tries after a cancel or a job-level timeout, but that is best effort and unverified: an issue that still lost its label is restarted with "Run workflow". Because the label is gone before the dispatch, overlapping or consecutive sweeps never release an issue twice. The dispatched run's actor is `github-actions[bot]`, which is why that bot is allow-listed in `claude-issue.yml` (D94). It needs no secrets, only `GITHUB_TOKEN` with `issues: write` and `actions: write`.

### PR review (`claude-review.yml`)

- Every same-repo PR is assigned to the owner when opened.
- Claude (Sonnet) reviews when the PR is opened by the owner or `claude[bot]`, carries the `@claude` label and is not a draft; adding the label later starts it too. New commits trigger a re-review limited to what changed.
- The action accepts `claude[bot]` (author of pipeline PRs) and `coderabbitai[bot]` (it may cause PR events); the review still requires an owner- or `claude[bot]`-authored PR with `@claude` (D94).
- Each finding is an inline comment on the exact lines (one thread each), in English; the reviewer adds fitting existing labels and ends with one summary comment.

## Local agent settings

- `.claude/settings.local.json` holds personal Claude Code preferences (currently `"outputStyle": "Concise"`). It is ignored by a global gitignore rule and not part of the repo.
- Project-shared agent behavior goes in `AGENTS.md`/`CLAUDE.md` or a committed `.claude/settings.json`, never in the local file.
- `.cursor/rules/*.mdc` were removed; Cursor reads `AGENTS.md` natively.

## AI-related product facts

- Admin responses carry `X-Robots-Tag: noindex, nofollow, noarchive, nosniff…, noai, noimageai` (set in `src/proxy.ts`/`next.config.ts`; admin only on the allowed branch, API for `/api/**`).
- Skill category `ai` ("AI agents & tooling") lists Cursor, VS Code, Claude, GPT, Gemini and Lovable (D39).
- The terminal and admin do not call any AI service. There are no LLM calls in the app.

## Lessons for the next iteration

Things that cost time and are easy to repeat:

- **Cache Components looked right and was wrong** for this site: streamed `200`s break real 404/308 (D1b). Prove status codes against `next build && next start` before committing to a caching model.
- **React 19.3 rejects `<script>` created during client rendering**, including `next/script` (D21). Use `useServerInsertedHTML` from a client leaf.
- **zod v4 probes `new Function('')`**, a CSP violation, and bloats the client bundle: keep zod out of client code (D56).
- **Turbopack splits `@font-face`** into a render-blocking stylesheet when both layout and page import `styles/title-fonts.ts` (D67). Only the layout imports it.
- **`<html data-scroll-behavior="smooth">`** is required or card→detail transitions never form (D62).
- **Lighthouse under WSL** litters the repo with `C:\Users\…\lighthouse.*` and then breaks the Tailwind scanner (`rm -rf ./C:*`).
- **Playwright reuses a server on :3100**; kill stale ones by PID, never `pkill -f "next start"`.
- **Pin runners** (`ubuntu-24.04`): Playwright WebKit doesn't start on 26.04.
- **Peer ranges decide versions** (TypeScript 6.0, ESLint 9).
- **Don't leak the admin through side channels**: headers set in `next.config` apply to anonymous 404s too (D51); multipart POSTs get Next's 400, not 404 (D54).
- **Performance targets in the original spec are unmet** (D58, D60). Decide deliberately before spending effort there; don't tighten the floors without a plan.
- **A concurrency group serializes runs, it does not deduplicate them** (D95). A second sweep or dispatch simply waits and then does the same work. Make a trigger idempotent with a state check (remove the label before dispatching, skip what already has a plan or a PR), never by relying on timing.
- **Fixture changes need a re-seed** (`sanity:seed --reset` on `development`), or skills and categories drift between fixtures and Sanity (D39, SANITY.md).
- **Replace a Sanity type by expand and contract** (D93): add the new type and links, copy, switch writers and readers, and remove the old type last. Two facts set the order. Admin writes unset every stored field the converter does not emit, so an app version that does not know a new field erases it on save: register the field before writing data to it, and freeze edits while an older version is live. Strong references block the delete of a referenced document, drafts included, so unset the old links before deleting. Keep the old schemas and queries inside the migration module, so the script still runs after the app forgets the type.
