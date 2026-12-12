# Skills Reference

Skill selection, conflict notes, and visibility conventions for `cross-model-loop`. Workflow rules live in `SKILL.md`; this file only covers **which** skills to attach and **who** can see them.

## 1. Core vs. Conditional Skills

| Skill | Role | Who | Trigger / Scope | Watch out for |
| --- | --- | --- | --- | --- |
| `code-review-and-quality` | Core | Both sides | Runner self-review (Steps 2, 4); primary agent independent review (Step 3). | Only unresolved merge blockers require a pre-merge rework round; severity (`Critical` / `Required`) does not imply merge blocking — record the gate (`merge` / `release/cutover only` / `neither`) separately. If the runner surfaces a cleanup/dead-code question, primary agent decides or escalates per `SKILL.md`. |
| `github-push` | Core (Git phases) | Primary agent by default (Runner only if explicitly authorized for local commits) | Atomic local commit planning/creation and any authorized merge or push. | Delegate batch splitting and single-batch fast-path decisions to `github-push` itself; do not hardcode its section numbers or invent stricter split rules. |
| `write-notes-like-deepseek` | Conditional | Runner or Primary agent | Attach when the host repo already maintains a decision-note tree, or when the batch makes a non-trivial change (observable behavior, architecture, cross-file contract, tooling/process, testing strategy, on-disk/wire/config format) that warrants a decision record. | Follow host repo ADR/decision-doc conventions first. Skip for purely mechanical or local edits. If `docs/` does not exist, runner pauses note creation and reports the question to the primary agent. |

If a core skill is not installed in the current environment, keep its engineering outcome (structured self-review, clean atomic commits) without trying to re-specify the missing skill's full manual.

## 2. Task-Driven Optional Skills

Attach only when the batch hits the trigger, and name the skill explicitly in that turn's prompt. Skip any skill that is not installed.

| Skill | Visibility (typical setup) | Attach when |
| --- | --- | --- |
| `diagnosing-bugs` | Both sides | Root cause is unknown, a performance regression needs a baseline and bisection, or a previous fix failed. |
| `api-and-interface-design` | Both sides | The batch introduces or changes an API, module boundary, or cross-file contract. |
| `documentation-and-adrs` | Both sides | Public interfaces or user-visible behavior changed and README, API reference, or changelog must stay in sync, or stale manuals need detection. |
| `research` | Both sides | Implementation depends on external facts (third-party docs, protocol specs, error-code semantics). |
| `browser-harness` | Both sides | Page/UI behavior needs real-browser verification (if sandbox restricts browser/network in the runner, primary agent runs this verification in Step 3). |
| `ui-ux-pro-max` / `frontend-design` | Both sides | A UI design/implementation batch (they overlap; pick one per project). |
| `writing-for-agents` | Both sides | Editing a skill, `AGENTS.md`, or `CLAUDE.md`. |
| `web-gui-tester` | Primary agent only | Step 3 re-verification needs an interactive black-box GUI walkthrough. |
| `visualize` | Primary agent only | User should review an interactive preview before code changes. |
| `android-dev` / `ios-dev` | Primary agent only | Mobile app batch requiring an emulator run. |

**Overlap note**: If the installed `documentation-and-adrs` copy also includes ADR creation under `docs/decisions/`, avoid running both it and `write-notes-like-deepseek` for decision records in the same batch; let the host repo's convention choose one.

## 3. Visibility Convention Across Agents

- In this collaboration setup, shared skills installed under `~/.agents/skills` are visible to both the primary agent and Codex CLI. Skills installed only in primary-agent-specific locations (e.g. `~/.zcode/skills` or ZCode plugins) are applied by the primary agent in its own step.
- Codex CLI itself can also discover repo-level, user-level, and system-level skills depending on local configuration; treat the table above as a practical visibility guide and name every required skill explicitly in the turn prompt rather than relying on implicit discovery.
- `skeptical-code-review` is only triggered manually by the user (`/skeptical-code-review`) and must never be attached automatically by `cross-model-loop`.
