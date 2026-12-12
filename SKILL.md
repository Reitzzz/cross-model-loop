---
name: cross-model-loop
description: Orchestrate a primary agent (reviewer/integrator) with an external coding-agent CLI runner (Codex CLI today; extensible to DeepSeek Harness and Grok Build) in a strict discuss -> branch implement -> independent full review -> bounded rework -> merge loop. Use when collaborating across models/agents to fix batched issues, ship multi-step features with dual-agent verification, or resume an in-flight cross-model batch. Do not trigger for single-agent edits or read-only Q&A.
---

# Cross-Model Loop

The **primary agent** owns scope alignment, independent verification, full second-pass review, git merge/push, and issue closure. The **external runner** owns branch implementation, self-tests, self-review, local commits, and rework. Neither side skips the other's gate.

Host repo `AGENTS.md` / `CLAUDE.md` and direct user instructions override defaults here.

All wrapper commands run via Node from this skill's directory (`<SKILL_DIR>/scripts/cml.mjs`). Never assemble raw shell strings for prompts—write prompts to a temp file or pipe via stdin through `cml.mjs`.

## Skills

Three skills form the default toolchain. Their behavior is mandatory on every batch; the skill itself is the default implementation, so produce the same behavior by hand when one is not installed.

| Skill | Who | Where |
| --- | --- | --- |
| `code-review-and-quality` | Both sides | Runner self-review in Steps 2 and 4; primary agent's second review in Step 3 |
| `github-push` | Both sides | Runner's atomic local commits in Steps 2 and 4; primary agent's sequence audit, merge, and push in Steps 3 and 5 |
| `write-notes-like-deepseek` | Runner | Decision-note judgment in Steps 2 and 4 |

- **Name them in every exec prompt.** A skill the prompt leaves unnamed is used only if the runner happens to trigger it on its own.
- **No user sits in a runner turn.** These skills pause to ask the user, for example whether to create `docs/decisions/` or whether to delete dead code. Tell the runner to put each question in its reply, and relay it to the user yourself.

Every other skill is optional: attach it when the batch hits its trigger, and name it in that batch's prompt. [references/skills.md](references/skills.md) lists the candidates with a trigger for each; read it when writing an exec prompt and before the Step 3 review, and skip any listed skill that is not installed. The runner sees only the shared skills directory (`~/.agents/skills`), so a skill installed only for the primary agent is applied by the primary agent in its own step.

## 0. Preflight & Handoff Recovery

Run before starting or resuming a batch:

```bash
node <SKILL_DIR>/scripts/cml.mjs state show --cwd <REPO> --json
node <SKILL_DIR>/scripts/cml.mjs doctor --runner <RUNNER> --json
```

1. **Read handoff state**: Check `runner`, `model`, `reasoningEffort`, `threadId`, `batch`, `queue`, and `pauseReason`.
2. **Verify runner & models**: If switching models or choosing a new one, inspect available slugs read-only via `cml.mjs models --runner <RUNNER>`.
3. **Cache discipline**:
   - Same runner + same model within a batch/series: reuse the thread (`--session auto` resolves to `resume`) to keep prefix cache warm.
   - Switching runner or model, or starting an unrelated major series after a bloated session: start a fresh thread (`--session new`; `--session auto` also enforces this automatically on runner/model change).
4. **Confirm open-batch defaults only when unclear**: If target batch order, merge/push permission, or runner/model preference is unstated, ask once concisely; otherwise continue using established repo preferences.

Completion criterion: clean git baseline confirmed, runner binary healthy, and thread plan (`new` / `resume` / `fork`) settled.

## 1. Read-Only Alignment (`--mode discuss`)

Never let the external runner edit files before scope and edge cases are aligned.

1. Read relevant source files, tests, and repo docs yourself first so you bring grounded facts.
2. Write the alignment brief to an OS temp file (see [prompt templates](references/prompt-templates.md)) and dispatch:
   ```bash
   node <SKILL_DIR>/scripts/cml.mjs run \
     --cwd <REPO> --runner <RUNNER> --mode discuss \
     --model <MODEL> --reasoning <LEVEL> \
     --batch "<BATCH_LABEL>" \
     --prompt-file <TEMP_PROMPT_FILE> --json
   ```
3. Jointly eliminate **over-defensive code**, unverifiable theoretical branches, and un-reproducible bugs:
   - Un-reproducible or purely speculative item -> skip and document why.
   - Real-device-only final verification (e.g. mobile WebView, native IME) -> cover locally with deterministic tests and record the exact manual verification boundary.
   - Product semantics or data-metric ambiguity (e.g. hiding vs. changing user-visible numbers) -> **stop and ask the user** with concrete evidence before implementing.

Completion criterion: both agents agree on exact files, behavioral boundaries, test cases, and non-goals, with zero unresolved product questions.

## 2. External Runner Implementation (`--mode exec`)

Dispatch the agreed scope in writable mode:

```bash
node <SKILL_DIR>/scripts/cml.mjs run \
  --cwd <REPO> --runner <RUNNER> --mode exec \
  --model <MODEL> --reasoning <LEVEL> \
  --batch "<BATCH_LABEL>" --branch "<FEATURE_BRANCH>" \
  --prompt-file <TEMP_PROMPT_FILE> --json
```

Non-negotiable runner boundaries (include in every exec prompt):
- Create a fresh feature branch from latest target base (e.g. `main`).
- Follow fail-first regression testing and the repo conventions for i18n, docs, and secret checks.
- Self-review with `code-review-and-quality` and pass the `write-notes-like-deepseek` write-or-not judgment.
- Split work into **atomic local commits** via `github-push` (read its batch-splitting and commit sections, Sections 2, 4, and 5, before staging—separate independent fixes, feature layers, and closing docs, and verify each commit's staged scope). The external runner must never `git merge` into the main branch, `git push`, close issues, or touch production deployments.

Completion criterion: runner exits 0, working tree is clean on the feature branch, and atomic local commits cleanly cover the agreed scope.

## 3. Independent Second-Pass Review & Verification

Treat every claim in the external runner's report as **unverified** until you observe it yourself.

1. Inspect the full diff (`git diff <BASE>..HEAD`), commit sequence (`git log --stat <BASE>..HEAD`), and surrounding callers/tests—not just changed hunks. Run the five-axis review from `code-review-and-quality` on it, and check commit atomicity against `github-push` Section 5 (if the runner bundled unrelated fixes, layers, or closing docs into one monolithic commit, either include the split in an already-open rework round or rewrite the local branch via `github-push` Section 6 before Step 5).
2. Independently run the repo's real test suites, linters, typechecks, doc/i18n/secret checks, and build (plus real-browser/DB checks when behavior touches UI or migrations).
3. If an unrelated test flakes under parallel load, re-run it isolated (or against base commit) to prove whether it is pre-existing rather than hand-waving it away.
4. Classify every concrete finding with file/line evidence into the two tiers that decide whether it blocks the merge:
   - **Blocking (Critical / Required)**: correctness, security, data integrity, contract breach, missing required check. Label a concern Required whenever it matters enough to be worth a rework round on its own.
   - **Non-blocking (Optional / Nit / FYI)**: consistency, edge-case hardening, readability, doc/line-reference drift, flaky timing in tests, or an observation that needs no change. Never opens a rework round on its own.

Completion criterion: full diff audited, all local checks independently observed, and findings list finalized.

## 4. Bounded Rework Loop (Blocking Findings Only, Max 3 Rounds)

A rework round opens only when at least one **blocking** finding is open. Non-blocking findings never open a round on their own.

1. Check `reworkRound` against `maxReworkRounds` (default `3`).
2. If under the cap, increment `--rework-round` and send the findings back to the runner via `--mode exec --session auto` in two labelled groups:
   - **Blocking**: fix every item, with exact file/line references.
   - **Non-blocking**: included only because this round is already open. The runner changes an item when the fix is cheap and clearly correct, and otherwise skips it with a one-line reason.

   Then return to Step 3 to re-verify independently.
3. If the cap is reached with a blocking finding still open, pause and escalate the remaining diff to the user with both positions.

When no blocking finding is open, proceed to Step 5 as-is: leftover non-blocking findings are neither escalated nor treated as open disagreement. Carry them into the handoff `--notes` so a later batch can pick them up.

Completion criterion: zero open blocking findings, or a user decision recorded after the cap.

## 5. Closeout, Integration & Handoff

Only after Step 3 + Step 4 reach zero open blocking findings, and within explicit user authorization:

1. Merge the feature branch into the base branch with `--no-ff` (preserving batch history), using `github-push` for the merge and push.
2. Push to the authorized remote and close matching issues if authorized.
3. Delete the merged local feature branch and verify `git status` is clean.
4. **Never touch production deployment, server configs, or `.env`/credentials** unless separately and explicitly authorized.
5. Update handoff state so any later session can resume immediately:
   ```bash
   node <SKILL_DIR>/scripts/cml.mjs state set --cwd <REPO> \
     --status idle --batch "" --branch "" --rework-round 0 \
     --queue "<REMAINING_BATCHES>" --notes "<BRIEF_HANDOFF>"
   ```
   If the user asked to pause after a specific batch, set `--status paused --pause-reason "<REASON>"` and stop cleanly.

## Guardrails & Runner Details

- **Hard security boundary**: Never read, print, or commit runner credentials (e.g. `~/.codex/auth.json`, `.sandbox-secrets`) or repo `.env` files.
- **Built-in CLI hazard guards**: `cml.mjs` dynamically resolves binaries (including Windows Store Appx version changes), forces explicit `sandbox_mode` on every turn to prevent sticky `read-only` locks, feeds prompts through `stdin` to eliminate shell expansion, and auto-forks on active-writer lock conflicts without deleting `.lock` files.
- For runner adapter details and how to wire **DeepSeek Harness** or **Grok Build**, read [references/runners.md](references/runners.md).
- For reusable prompt skeletons across discuss / exec / rework turns, read [references/prompt-templates.md](references/prompt-templates.md).
