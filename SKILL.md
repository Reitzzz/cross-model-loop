---
name: cross-model-loop
description: Orchestrate a primary agent (reviewer/integrator) with an external coding-agent CLI runner (Codex CLI today; extensible to DeepSeek Harness and Grok Build) through read-only alignment, branch implementation, independent review, bounded rework, and release gating. Use when collaborating across models/agents to fix batched issues, ship multi-step features with dual-agent verification, or resume an in-flight cross-model batch. Do not trigger for single-agent edits or read-only Q&A.
---

# Cross-Model Loop

The **primary agent** owns scope alignment, branch/worktree setup, staging and atomic local commits (by default), independent review and verification, final release gating, and any authorized merge/push/issue closure. The **external runner** owns sandboxed code implementation, available self-tests, self-review, rework, and commit-split recommendations. Neither side skips the other's gate.

Host repo `AGENTS.md` / `CLAUDE.md` and direct user instructions override defaults here.

All wrapper commands run via Node from this skill's directory (`<SKILL_DIR>/scripts/cml.mjs`). Never assemble raw shell strings for prompts—write prompts to a temp file or pipe via stdin through `cml.mjs`.

## Skills & Escalation

`cross-model-loop` coordinates the collaboration loop and delegates specialized engineering rules to dedicated skills rather than duplicating them:

- **Core skills**:
  - `code-review-and-quality`: runner self-review (Steps 2 and 4) and primary agent independent review (Step 3).
  - `github-push`: atomic commit planning, local commit creation, and any authorized merge/push (delegated by business purpose and dependency order—do not invent conflicting split rules here).
- **Conditional & task-driven skills**:
  - `write-notes-like-deepseek`: attach when the host repo uses decision notes or the batch introduces a non-trivial behavior/architecture/contract/process change that warrants a decision record; follow host repo documentation conventions.
  - Other optional skills (`diagnosing-bugs`, `api-and-interface-design`, `documentation-and-adrs`, etc.): attach only when triggered by the batch.

See [references/skills.md](references/skills.md) for triggers, conflicts, and skill visibility across agents. If a core skill is not installed, preserve its engineering goal (structured self-review, atomic commits) without trying to reproduce every missing rule mechanically.

**Runner questions & escalation**:
- A runner turn is non-interactive. Instruct the runner to pause any step blocked on an open question and list the question with concrete evidence in its reply.
- The **primary agent** investigates and decides internal implementation details itself; escalate to the user only for material product/contract ambiguity, high-cost trade-offs, or actions outside existing authorization.

## 0. Preflight & Handoff Recovery

Run before starting or resuming a batch:

```bash
node <SKILL_DIR>/scripts/cml.mjs state show --cwd <REPO> --json
node <SKILL_DIR>/scripts/cml.mjs doctor --runner <RUNNER> --json
```

1. **Read handoff state**: Check `runner`, `model`, `reasoningEffort`, `threadId`, `batch`, `branch`, `queue`, `pauseReason`, and `notes`.
2. **Record workspace baseline**: Inspect current branch, base SHA, staged, unstaged, and untracked files. Read-only discussion is allowed on a dirty working tree; **never** `stash`, reset, or clean existing user changes to make a tree look clean.
3. **Verify runner & models**: If switching models or choosing a new one, inspect available slugs read-only via `cml.mjs models --runner <RUNNER>`.
4. **Session & cache discipline**:
   - Thread reuse is scoped to the **same execution worktree**.
   - Same worktree + same runner + same model: reuse the thread (`--session auto` resolves to `resume`) to keep prefix cache warm.
   - Switching runner or model, switching to a separate worktree, or starting an unrelated major series after a bloated session: start a fresh thread (`--session new` with an explicit alignment summary; `--session auto` also enforces a fresh thread on runner/model change within a worktree).
5. **Check authorization & defaults**: Note what Git actions are already authorized (local branch/commits only, merge, push, branch cleanup, issue closure). Ask once concisely only when critical scope, model preference, or required authorization is unclear.

Completion criterion: workspace baseline and existing authorizations recorded, runner healthy, and execution directory / thread plan settled.

## 1. Read-Only Alignment (`--mode discuss`)

Never let the external runner edit files before scope and boundaries are aligned.

1. Read relevant source files, tests, and repo docs yourself first so you bring grounded facts.
2. Write the alignment brief to an OS temp file (see [prompt templates](references/prompt-templates.md)) and dispatch:
   ```bash
   node <SKILL_DIR>/scripts/cml.mjs run \
     --cwd <REPO> --runner <RUNNER> --mode discuss \
     --model <MODEL> --reasoning <LEVEL> \
     --batch "<BATCH_LABEL>" \
     --prompt-file <TEMP_PROMPT_FILE> --json
   ```
3. **Admit a bug fix only on evidence.** Before assigning a fix or rework, record the affected revision, supported entry point and trigger, expected versus observed behavior, and evidence limits. Admit a finding when a supported path reproduces it, or when code, logs, or a deterministic test establish a reachable path and a violated contract. Intermittent or device-only defects do not need a local reproduction if the evidence establishes the defect; align on a proxy test and state its limits. Do not require a bug reproduction for a new feature.
   - A failed reproduction is not proof of impossibility. To reject a path as unreachable, cite the lock, transaction, constraint, or deployment boundary that rules it out. Synthetic-only failures without a supported path or violated contract are hardening, not required fixes. Inconclusive findings stay read-only.
   - Resolve ambiguity about product behavior or public contracts from repository evidence first. If a decision is still needed, ask the user and record it in the handoff or an existing relevant root `docs/` document. Do not create a dedicated escalation file. Pause only dependent work.

Completion criterion: both agents agree on behavioral boundaries, implementation scope, acceptance criteria, non-goals, and triggered skills. Exact file lists may adjust reasonably during implementation for tightly coupled callers/types/tests; scope-expanding changes return to alignment first.

## 2. Sandboxed Implementation & Local Commit (`--mode exec`)

1. **Prepare a clean execution directory & branch (primary agent)**:
   - On first implementation: if the original working tree is clean, create a fresh `<FEATURE_BRANCH>` from the aligned base SHA. If the original working tree has user changes, create an isolated `git worktree` + `<FEATURE_BRANCH>` from the aligned base SHA (record the worktree path in the original repo's handoff `--notes`, use `--cwd <WORKTREE>` and `--session new` with the aligned summary for the first turn, then `--session auto` for subsequent turns inside that worktree).
   - Exception: running in-place on a dirty tree is allowed only when no branch switch is needed, modified files and staging are strictly isolated from user changes, and test results are unaffected.
   - Always verify the execution directory's branch and `HEAD` SHA before dispatching.
2. **Dispatch the runner (`workspace-write` by default)**:
   ```bash
   node <SKILL_DIR>/scripts/cml.mjs run \
     --cwd <EXEC_DIR> --runner <RUNNER> --mode exec \
     --model <MODEL> --reasoning <LEVEL> \
     --batch "<BATCH_LABEL>" --branch "<FEATURE_BRANCH>" \
     --prompt-file <TEMP_PROMPT_FILE> --json
   ```
   - `cml.mjs` passes explicit `sandbox_mode=workspace-write` and `approval_policy=never` by default (Codex keeps `.git` metadata read-only under `workspace-write`, including worktree `.git` pointers).
   - The runner implements the agreed scope, runs available tests inside the sandbox, performs self-review (`code-review-and-quality`), updates decision notes only when triggered, and returns a summary with proposed atomic commit groupings plus any sandbox-blocked checks.
   - Pass `--sandbox danger-full-access` only when a turn genuinely requires elevated privileges and user authorization covers the impact; **never** auto-escalate on command failure.
3. **Commit the candidate revision (primary agent)**:
   - Inspect the runner's changes and proposed split, verify staged scope and basic checks, and create clean atomic local commits on `<FEATURE_BRANCH>` via `github-push`.
   - Record the resulting commit SHA (`H1`) and confirm the execution working tree is clean (and any original user changes outside the batch are untouched).

Completion criterion: runner exits 0, candidate atomic local commit(s) recorded at `H1` on `<FEATURE_BRANCH>`, and execution directory is clean.

## 3. Independent Review & Verification

Treat every claim in the external runner's report as **unverified** until you observe it yourself.

1. **Initial full review** (`BASE..H1`):
   - Inspect the full diff, commit sequence, and surrounding callers/tests using `code-review-and-quality`.
   - Independently execute the repo's applicable tests, linters, typechecks, doc/i18n/secret checks, and build (plus any checks blocked by the runner's sandbox, such as real-browser, network, or DB verification).
   - If an unrelated test flakes under parallel load, re-run it isolated (or against the base commit) to prove whether it is pre-existing.
2. **Assess before seeing upstream labels.** When commissioning an independent review, provide source locations, trigger, observations, and applicable contracts, without the upstream severity or blocking recommendation. Preserve the original report separately. A reviewer already exposed to it can reassess, but do not call that first pass blind. After recording an independent verdict, compare any disagreement on reachability, impact, and which action it blocks. Merge findings with the same root cause without losing distinct regression cases.
3. **Classify findings with file/line evidence.** Record severity and what the finding blocks separately: `merge`, `release/cutover only`, or `neither`. Only unresolved merge blockers require a pre-merge rework round. Missing mandatory evidence blocks only the action that requires it; do not call it a confirmed defect. Send the implementer the final decision, not the upstream label.

Completion criterion: full diff audited, independent verification observed, and findings classified.

## 4. Bounded Rework Loop & Final Release Gate

A rework round opens **only** when at least one **merge blocker** is open (default cap: `maxReworkRounds = 3`).

1. **Dispatch targeted rework**:
   - Verify `<EXEC_DIR>` is still on `<FEATURE_BRANCH>` at the last reviewed SHA (`H_prev`)—do **not** create a new branch.
   - Increment `--rework-round` and dispatch via `--mode exec --session auto` (inside `<EXEC_DIR>`) with two labelled groups:
     - **Merge blockers**: fix every item with file/line evidence (or dispute with concrete code/runtime evidence).
     - **Non-blocking**: include only in-scope items with clear payoff; the runner fixes them if cheap and clearly correct, otherwise skips with a one-line reason.
2. **Commit & incremental re-verification**:
   - Primary agent reviews the runner's rework edits, creates atomic fix commit(s) (`H_next`) on `<FEATURE_BRANCH>` via `github-push` (no temporary WIP commits; keep meaningful fix commits or rewrite history only under `github-push` authorization).
   - Re-verify the increment (`H_prev..H_next`): reproduce and confirm each merge-blocker fix plus affected callers and targeted regressions.
   - **Expand verification scope** when rework touches public interfaces, shared modules, dependencies/lockfiles, build/config, DB schema, cross-module flows, or whenever impact boundaries are uncertain.
   - Repeat up to `maxReworkRounds`; if a merge blocker remains open at the cap, pause and escalate both positions to the user.
3. **Final Release Gate (required before Step 5, regardless of merge authorization)**:
   - Review the cumulative diff (`BASE..HEAD`) and commit sequence (`git log --stat BASE..HEAD`).
   - Confirm that the **final `HEAD`** has real observed pass evidence for all mandatory project gates (and all change-triggered gates applicable to the cumulative diff). Previously observed primary-agent results on the exact same `HEAD` may be reused; never mark review passed with an unverified mandatory gate, and record any uncovered environment/CI boundaries explicitly.
   - For leftover non-blocking findings, carry into handoff `--notes` **only** items with clear follow-up value; drop noise.

Completion criterion: zero open merge blockers (or user decision recorded at cap) and final release gate satisfied on final `HEAD`.

## 5. Authorized Closeout & Handoff

Execute **only** the integration actions covered by explicit user authorization; completing local branch implementation, independent review, and handoff state is a valid stopping point when merge/push is not authorized.

1. **Local merge (if authorized)**: Merge `<FEATURE_BRANCH>` into the base branch via `github-push` (preserving batch history with `--no-ff` when appropriate). If the original working tree still has uncommitted user changes, do **not** force-switch or merge there—leave the verified `<FEATURE_BRANCH>` intact and report the state.
2. **Push & cleanup (if separately authorized)**: Push to the authorized remote, delete the merged local feature branch (and clean up any temporary worktree created for this batch), and close matching issues only if authorized.
3. **Hard boundary**: Never touch production deployments, server configs, or `.env`/credentials unless separately and explicitly authorized.
4. **Update handoff state**:
   ```bash
   node <SKILL_DIR>/scripts/cml.mjs state set --cwd <REPO> \
     --status idle --batch "" --branch "" --rework-round 0 \
     --queue "<REMAINING_BATCHES>" --notes "<VALUABLE_FOLLOWUPS_OR_WORKTREE_INFO>"
   ```
   If pausing after a batch, set `--status paused --pause-reason "<REASON>"`.

## Guardrails & References

- **Hard security boundary**: Never read, print, or commit runner credentials (e.g. `~/.codex/auth.json`, `.sandbox-secrets`) or repo `.env` files.
- **Built-in CLI safeguards**: `cml.mjs` dynamically resolves binaries (including Windows Store Appx updates), enforces explicit `sandbox_mode` (`read-only` / `workspace-write` default) and rejects conflicting `extraArgs`, pipes prompts via `stdin` (`shell: false`), preserves existing state and `--output-file` on failed runs, and auto-forks on active writer-lock conflicts without deleting `.lock` files.
- Prompt skeletons and optional role/model overlays (paste into the actual turn): [references/prompt-templates.md](references/prompt-templates.md)
- Skill triggers, conflicts, and visibility: [references/skills.md](references/skills.md)
- Runner adapters and extension guide: [references/runners.md](references/runners.md)
