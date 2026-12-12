# Prompt Templates

Write the rendered prompt to an OS temp file and pass it via `--prompt-file <path>` (or pipe via `stdin`) to `scripts/cml.mjs run`.

---

## 1. Read-Only Alignment (`--mode discuss`)

```markdown
Read-only alignment turn (do NOT edit files, create branches, or commit).

Target batch: <BATCH_ID / ISSUE NUMBERS>
Base commit: <BASE_BRANCH>@<SHORT_SHA>

Context & candidate scope:
- <Item 1: problem statement, relevant file:line, suspected root cause>
- <Item 2: ...>

Please inspect the relevant code and respond concisely on:
1. Whether each item is genuinely reproducible on the user side, or if any part is over-defensive / speculative and should be dropped.
2. Exact files, interfaces, and edge cases to change (and what must stay untouched).
3. Required tests (unit / integration / browser / DB) and any real-device verification boundaries that cannot be automated locally.
4. Any product or compatibility ambiguity that needs a user decision before coding.
```

---

## 2. Branch Implementation (`--mode exec`)

```markdown
Implementation turn for <BATCH_ID> based on the aligned plan.

Branch & Git rules:
- Start from latest `<BASE_BRANCH>` (`<SHORT_SHA>`) on a new branch `<FEATURE_BRANCH>`.
- Split the work into clean **atomic local commits** ordered by dependency (separate unrelated bug fixes, feature layers, and closing contract/decision docs), verifying each commit's staged scope before committing.
- Do NOT merge into `<BASE_BRANCH>`, do NOT push, do NOT close issues, and do NOT touch deployment/server configs or `.env`.

Skills for this turn (use each by name; when one is not installed, produce the same behavior by hand):
- `code-review-and-quality`: self-review the change on its five axes before committing.
- `write-notes-like-deepseek`: run its write-or-not judgment; write a decision note only when it calls for one.
- `github-push`: read Sections 2, 4, and 5 before staging to plan and verify atomic local commits (commit scope only; never push or merge).
- <OPTIONAL_SKILL>: <what to use it for> (delete this line when none).

No user is present in this turn: when a skill wants to ask the user something, put the question in your reply.

Agreed scope:
- <Final aligned bullet 1>
- <Final aligned bullet 2>

Verification & self-review requirements:
- Add fail-first regression tests before/alongside the fix and confirm they cover the real path.
- Run the repo's required checks (tests, lint, typecheck, i18n/docs/secrets, build) and report exact pass/fail counts.
- Perform a full self-review across correctness, edge cases, security/permissions, regressions, and docs before committing.
- Summarize: commit SHA(s) with each commit's purpose, changed files, exact verification commands/results, and any remaining manual/device-only checks.
```

---

## 3. Rework Turn (`--mode exec`, Round N of 3)

```markdown
Second-pass independent review findings for <BATCH_ID> (Rework Round <N>/<MAX>).

Current branch: `<FEATURE_BRANCH>`@`<HEAD_SHA>`
Keep changes scoped to this batch.

Skills for this turn: self-review the fixes with `code-review-and-quality`, bring the batch's decision note up to date when `write-notes-like-deepseek` calls for it, and make atomic local commits with `github-push` (read Sections 2 and 4; commit scope only, separating unrelated fixes rather than bundling them into one commit). <OPTIONAL_SKILL>: <what to use it for>. No user is present in this turn: when a skill wants to ask the user something, put the question in your reply.

Blocking — fix every item, with regression tests where applicable:
1. [Critical|Required] `<file>:<line>` — <Observed defect / evidence>. Expected fix: <Concrete requirement>.

Non-blocking — this round is already open, so change these only when the fix is cheap and clearly correct; otherwise skip the item with a one-line reason:
2. [Optional|Nit|FYI] `<file>:<line>` — <Observation>. Suggested change (may be none): <Suggestion>.

After fixing:
- Re-run all affected tests and repo gates; report exact results.
- Commit locally on `<FEATURE_BRANCH>` (do NOT merge or push).
- If you believe a blocking item is factually incorrect, cite exact code or runtime evidence and leave it unfixed for the reviewer to rule on.
```
