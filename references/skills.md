# Skills Reference

How `cross-model-loop` uses other skills. The rules are in `SKILL.md` under **Skills**; this file carries the detail behind them.

## 1. Default toolchain

Behavior is mandatory on every batch, with the skill as the default implementation: when one is not installed, produce the same behavior by hand.

| Skill | Who | Step | Behavior it produces | Watch out for |
| --- | --- | --- | --- | --- |
| `code-review-and-quality` | Both sides | Runner: 2, 4. Primary agent: 3. | A five-axis review: correctness, readability, architecture, security, performance. | Only its Critical and unprefixed Required findings must be fixed, which matches the two-tier gate. It asks before deleting dead code. |
| `github-push` | Both sides | Runner: 2, 4. Primary agent: 3, 5. | Atomic local commits split by independent purpose and dependency order (separating unrelated fixes and closing docs), each verified at its staged state and formatted under repo conventions. | Require reading Sections 2, 4, and 5 before staging—runners that skim only message formatting dump a whole batch into one commit. Scope the runner to local commits (no push or merge). |
| `write-notes-like-deepseek` | Runner | 2, 4 | Its write-or-not judgment on every batch: a non-trivial change gets a decision note, a mechanical one does not. | It asks when the repository has no `docs/` directory. |

## 2. Optional skills

Attach one when the batch hits its trigger, then name it in that batch's prompt. Skip any listed skill that is not installed.

| Skill | Visible to | Attach when |
| --- | --- | --- |
| `diagnosing-bugs` | Both sides | The cause of a bug is unknown, a performance regression needs a baseline and bisection, or a fix did not hold. It builds a red-capable reproduction before any hypothesis, so a batch that starts from a known cause does not need it. |
| `api-and-interface-design` | Both sides | The batch adds or changes an API, a module boundary, or a cross-file contract. |
| `research` | Both sides | The plan depends on external facts such as third-party docs or error-code semantics. It writes a findings file into the repository. |
| `browser-harness` | Both sides | The batch changes a page or an interaction and needs a real browser to verify it. |
| `ui-ux-pro-max` or `frontend-design` | Both sides | A UI batch. They overlap, so pick one per project. |
| `writing-for-agents` | Both sides | The batch edits a skill or an `AGENTS.md` / `CLAUDE.md`. |
| `documentation-and-adrs` | Both sides | The batch adds or changes a public interface or user-visible behavior and the API docs, README, or changelog must follow; or the primary agent needs to tell which manuals are older than the code they describe. |
| `web-gui-tester` | Primary agent only | The Step 3 re-verification calls for a black-box walkthrough of the interface. |
| `visualize` | Primary agent only | A UI batch where the user should see a preview before the code changes. |
| `android-dev` / `ios-dev` | Primary agent only | A mobile app batch that needs an emulator run. |

`documentation-and-adrs` here means the copy with its decision-record section removed. The upstream copy also writes ADRs into `docs/decisions/` and overlaps `write-notes-like-deepseek`.

## 3. Who sees which skill

- The runner discovers skills only from the shared directory `~/.agents/skills`; Codex CLI lists it as skill root `r0`. Skills under `~/.zcode/skills` and ZCode plugins are invisible to it, so the primary agent applies those in its own step.
- `skeptical-code-review` starts only when the user types `/skeptical-code-review`, so it is never attached from here.
