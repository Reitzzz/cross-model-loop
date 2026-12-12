# Prompt Templates

`cml.mjs` passes the rendered prompt directly to the external runner without injecting `SKILL.md`. Keep every rendered prompt **self-contained** for that turn's directory, branch/SHA, scope, skills, verification expectations, hard boundaries, and non-interactive question handling.

Write the rendered prompt to an OS temp file and pass it via `--prompt-file <path>` (or pipe via `stdin`) to `scripts/cml.mjs run`.

---

Choose the prompt by the turn's role, not its place in the agent hierarchy. A delegated reviewer is a reviewer. Paste the matching short overlay into the actual prompt if the model family is known; otherwise use the common rules. These are emphasis cues, not different acceptance thresholds.

| Model family | Reviewer | Implementer / rework |
| --- | --- | --- |
| GPT / Codex | Before calling an edge case blocking, point to a supported reachable call path or a violated invariant and its impact. Do not treat a synthetic example as production evidence or dismiss a proved race because timing is rare. | Tie each new fallback, retry, validation branch, or abstraction to a current caller, explicit contract, or confirmed failure. Leave speculative hardening out; keep necessary regression tests. |
| Gemini | Separate direct reproduction, controlled fixtures, static inference, and untested paths. Do not infer general unavailability from one failed access method or production readiness from local checks. | For each acceptance criterion, separate what changed, what was verified, and what was not. Give the command and observed result for every pass claim. A mock pass is not an end-to-end or production pass. |

## 1. Read-Only Alignment (`--mode discuss`)

```markdown
Read-only alignment turn (do NOT edit files, create/switch branches, commit, merge, push, or touch credentials).

Target batch: <BATCH_ID / ISSUE NUMBERS>
Working directory: <REPO_PATH>
Base branch & commit: <BASE_BRANCH>@<SHORT_SHA>
Workspace baseline notes: <clean | existing user changes to leave untouched: ...>

Context & candidate scope:
- <Item 1: problem statement, relevant file:line, logs/contract evidence>
- <Item 2: ...>

<Selected reviewer overlay, if applicable>

Please inspect the relevant code and respond concisely on:
1. Evidence check per item: record the affected revision, supported entry point, trigger, expected versus observed behavior, and evidence limits. Confirm whether each item is backed by runtime results, logs, static code paths, or contract invariants. Flag purely speculative items (no trigger path or contract basis) to drop; for real defects that are hard to reproduce locally (races, device-only paths), explain why the condition is reachable and propose a deterministic check or a manual verification boundary. Leave inconclusive items read-only.
2. Behavioral boundaries, expected implementation scope, key files/interfaces, edge cases, and non-goals.
3. Required verification (unit / integration / build / browser / DB) and any checks likely blocked inside a `workspace-write` sandbox.
4. Triggered skills recommended for implementation, plus any genuine product or compatibility ambiguity that needs a decision before coding.
```

---

## 2. Sandboxed Implementation (`--mode exec`, Initial Turn)

```markdown
Implementation turn for <BATCH_ID> based on the aligned plan.

Execution context:
- Working directory: <EXEC_DIR> (clean directory prepared by primary agent)
- Target branch & base SHA: `<FEATURE_BRANCH>`@`<BASE_SHA>` (already checked out — do NOT create or switch branches)
- Sandbox mode: `workspace-write` (`.git` metadata is read-only; do NOT run `git commit`, `git checkout`, `git merge`, `git push`, `git stash`, or `git reset`)

Hard boundaries:
- Keep changes within the agreed scope; small adjustments to tightly coupled callers/types/tests are fine if explicitly listed in your report. Stop and report if the fix requires expanding scope.
- Do NOT merge, push, close issues, touch deployment/server configs, or read/modify `.env` or credential files.
- Do NOT touch unrelated pre-existing user changes (if running in-place on a documented baseline).

Skills for this turn (apply each explicitly; omit unused optional lines):
- `code-review-and-quality`: self-review your changes before finishing.
- <CONDITIONAL/OPTIONAL_SKILL>: <exact purpose for this turn>

Non-interactive rule:
- No user is present in this turn. If a skill or ambiguity requires a decision, pause any step that depends on it and list the question with concrete evidence in your reply for the primary agent to resolve.

Agreed scope & acceptance criteria:
- For bug fixes, include only confirmed findings with the reachable path or violated contract; list deferred or unverified items under non-goals. Do not change public contracts to satisfy a mock.
- <Final aligned bullet 1>
- <Final aligned bullet 2>
- Non-goals: <Explicitly out-of-scope items>

<Selected implementer overlay, if applicable>

Verification & report requirements:
- Add fail-first regression tests covering the real code path where applicable.
- Run all applicable checks available inside the sandbox and report exact commands and pass/fail counts; explicitly list any checks blocked by sandbox restrictions (e.g. network, external cache, real browser) for the primary agent to run.
- Summarize: changed files (noting any reasonable adjacent adjustments), proposed atomic commit grouping (by business purpose and dependency order) for the primary agent to commit, self-review outcome, verification results, and any open questions or remaining manual verification boundaries.
```

*(If a turn is explicitly authorized for runner-owned local commits under `--sandbox danger-full-access`, replace the `.git` read-only bullet with explicit local-commit instructions using `github-push`, while keeping all no-merge/no-push/no-issue-closure/no-deploy/no-credentials boundaries intact.)*

---

## 3. Independent Review Turn (read-only)

```text
Review <BASE>..<HEAD> in <CWD> without editing. Use the relevant review skill if available. Apply a reviewer overlay only if one is included below.
Candidate evidence: <file:line, supported entry point, trigger, expected behavior, observed evidence and limits>. Omit upstream severity, blocking recommendations, and wording that reveals the prior verdict.
For each root cause, keep distinct failing scenarios. Report independently: evidence level, production reachability, impact, severity, and whether it blocks merge, rollout only, or neither. Separate a missing required verification from a demonstrated runtime defect. A test that already fails on the same mechanism does not need a duplicate; a mock that bypasses the mechanism does not establish coverage.
Record the first verdict before any comparison with upstream labels. If already exposed to those labels, identify the result as a reassessment.
<Selected reviewer overlay, if applicable>
```

## 4. Rework Turn (`--mode exec`, Round N of MAX)

```markdown
Independent review rework for <BATCH_ID> (Rework Round <N>/<MAX>).

Execution context:
- Working directory: <EXEC_DIR>
- Current branch & reviewed HEAD: `<FEATURE_BRANCH>`@`<LAST_REVIEWED_SHA>` (stay on this branch — do NOT create or switch branches)
- Sandbox mode: `workspace-write` (do NOT run `git commit`, `git checkout`, `git merge`, `git push`, `git stash`, or `git reset`)

Hard boundaries:
- Keep edits tightly scoped to the listed findings for this batch.
- Do NOT merge, push, close issues, touch deployment/server configs, or read/modify `.env` or credential files.
- No user is present in this turn: if a finding or skill raises an open question, pause the dependent step and report the question with exact evidence for the primary agent to rule on.

Skills for this turn:
- `code-review-and-quality`: self-review the fixes.
- <CONDITIONAL/OPTIONAL_SKILL>: <only if triggered by these fixes>

Merge blockers — address the confirmed items below (final adjudication only; omit upstream labels). Reuse existing regression coverage when it demonstrably fails on the same mechanism:
1. [Critical|Required] `<file>:<line>` — <Observed defect / evidence>. Expected fix: <Concrete requirement>.

Non-blocking — included only because this rework round is already open; fix only when in-scope, cheap, and clearly correct, otherwise skip with a one-line reason:
2. [Optional|Nit|FYI] `<file>:<line>` — <Observation>. Suggested change (may be none): <Suggestion>.

<Selected implementer overlay, if applicable>

Verification & report requirements:
- If you believe a merge-blocker item is factually incorrect, cite exact code or runtime evidence and leave it unfixed for the primary agent to rule on.
- Re-run tests and checks covering the fixed paths and affected callers (flag any sandbox-blocked checks for the primary agent).
- Summarize: per-item resolution (fixed / disputed / skipped + reason), changed files, proposed atomic commit grouping for the primary agent, and exact verification commands/results.
```
