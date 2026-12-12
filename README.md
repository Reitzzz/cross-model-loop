# cross-model-loop

A reusable Agent Skill and zero-dependency Node.js CLI wrapper for **cross-model / dual-agent engineering collaboration**:

```text
Primary Agent (Reviewer / Integrator)
   │
   ├─ 0. Preflight & baseline check (dirty tree allowed for discuss; isolated worktree if needed for exec)
   ├─ 1. Read-only alignment         ──► External Runner (discuss / read-only)
   ├─ 2. Branch/worktree + implement ──► External Runner (exec / workspace-write by default)
   │     └─ Primary Agent verifies & creates atomic local commit (H1)
   ├─ 3. Independent review & verification (Primary Agent audits BASE..H1 & runs real checks)
   ├─ 4. Bounded rework loop (merge blockers only, max 3 rounds; incremental commits H2..Hn)
   │     └─ Final Release Gate on final HEAD (mandatory regardless of merge authorization)
   └─ 5. Authorized closeout (merge / push / branch cleanup / issue closure) & handoff state
```

Designed to work with **OpenAI Codex CLI** out of the box and structured with a clean runner registry so **DeepSeek Harness**, **Grok Build**, or other CLI coding agents can plug into the same workflow without rewriting the SOP.

---

## Why this exists

Running two heterogeneous coding agents together across multi-batch bugfixes catches real defects that a single model misses—but raw CLI orchestration hits the same operational traps over and over:

| Operational trap | How `cross-model-loop` solves it |
| --- | --- |
| Windows Store Appx upgrades silently change `codex.exe` paths | Dynamically resolves `CODEX_BIN` -> `PATH` -> `Get-AppxPackage OpenAI.Codex` on every run |
| Sticky `read-only` sandbox after a discussion turn breaks `exec resume` | Exposes semantic `--mode discuss` / `--mode exec`, emits explicit `sandbox_mode` (`read-only` / `workspace-write` default) on every turn, and rejects conflicting passthrough flags |
| Desktop app holds a writer lock (`code -32600`) on the active thread | Never deletes `.lock` files; automatically retries via `exec fork` and records the new thread ID |
| Switching models inside one thread trashes prompt prefix caching | Tracks `(runner, model, threadId)` per execution worktree, opens a clean thread on model/runner switch, and avoids polluting state on failed runs |
| Shell quoting/backticks in prompt strings create stray files in repos | Spawns binaries with `shell: false`, pipes prompts exclusively over `stdin`, and atomically replaces `--output-file` only on success |
| Multi-session handoffs lose track of batch queue and thread IDs | Stores a lightweight per-worktree JSON handoff state card in OS `TEMP` (never dirties the repo) |

---

## Installation

### As a global Agent Skill

Clone into your global skills directory (`~/.agents/skills/` is auto-discovered by ZCode, Codex, and compatible agents):

```bash
git clone https://github.com/Reitzzz/cross-model-loop.git ~/.agents/skills/cross-model-loop
```

Verify installation and check your local runner environment:

```bash
cd ~/.agents/skills/cross-model-loop
npm test
node scripts/cml.mjs runners
node scripts/cml.mjs doctor --runner codex
```

Requires **Node.js >= 20** (zero third-party dependencies).

---

## Quick CLI Usage

```bash
# 1. Inspect available runners and local binary health
node scripts/cml.mjs runners
node scripts/cml.mjs doctor --runner codex

# 2. List locally cached model slugs & reasoning levels (read-only, never touches secrets)
node scripts/cml.mjs models --runner codex

# 3. Check or update per-worktree cross-session handoff state (stored in OS TEMP)
node scripts/cml.mjs state show --cwd /path/to/repo
node scripts/cml.mjs state set --cwd /path/to/repo --batch "Batch 1" --queue "Batch 2,Batch 3"

# 4. Run a read-only alignment turn (prompt piped safely via file or stdin)
node scripts/cml.mjs run \
  --cwd /path/to/repo \
  --runner codex \
  --mode discuss \
  --model <model-slug> \
  --reasoning high \
  --prompt-file /tmp/discuss-prompt.md \
  --json

# 5. Run a sandboxed implementation or rework turn (defaults to workspace-write)
node scripts/cml.mjs run \
  --cwd /path/to/repo-or-worktree \
  --runner codex \
  --mode exec \
  --model <model-slug> \
  --reasoning high \
  --branch feat/batch-1 \
  --prompt-file /tmp/exec-prompt.md \
  --json
```

### Session policy (`--session`)

- `auto` (default): resumes the current execution worktree's saved thread when `runner` and `model` match; automatically starts a fresh thread when `runner` or `model` changes to keep prefix cache hit rates high.
- `new`: always starts a fresh thread (use when switching to an isolated worktree or starting an unrelated major task series).
- `resume`: explicitly resumes a thread (refuses cross-model resume unless `--allow-model-switch-resume` is passed).
- `fork`: forks an existing thread into a new thread ID.

### Windows sandbox setup prompts

Run `node scripts/cml.mjs doctor --runner codex --json` from the skill directory in the same shell used to launch cml. Compare `binary`, `source`, and `version` with the runtime you expect: `CODEX_BIN` takes precedence over `PATH`, then the desktop Appx binary. Doctor checks discovery and the CLI version only; it does not start the sandbox, so a successful doctor is not proof that sandbox setup works.

Legacy Windows setup can ask for administrator consent independently of Codex's command approval policy. If setup repeats, check whether the desktop and CLI are alternating runtimes, then consult the [Windows sandbox guide and MXC compatibility check](https://learn.chatgpt.com/docs/windows/windows-sandbox#mxc-compatibility). cml reports recognized setup failures without attempting setup again or falling back to broader permissions. The normal writer-lock retry remains separate.

Setup failure output identifies the matched error source and reason without starting a second process to probe the version. If you need the matched structured event's error text for local troubleshooting, add `--raw-setup-diagnostic` to the failing `run` command. It includes a bounded excerpt that can contain private information; inspect it before sharing. Stderr output is unchanged.

---

## Repository Layout

```text
cross-model-loop/
├── SKILL.md                             # Agent-facing workflow SOP & stage gates
├── README.md                            # Human-facing overview & CLI guide
├── LICENSE                              # MIT
├── package.json
├── references/
│   ├── runners.md                       # Runner adapter contract & extension checklist
│   ├── skills.md                        # Core, conditional, and task-driven skill triggers
│   └── prompt-templates.md              # Self-contained discuss / exec / review / rework templates
├── scripts/
│   ├── cml.mjs                          # Unified CLI entrypoint
│   ├── lib/
│   │   ├── exec-utils.mjs               # Safe spawn (shell: false) & JSONL parsing
│   │   ├── registry.mjs                 # Runner registry
│   │   └── state.mjs                    # OS-TEMP per-worktree handoff state & session planner
│   └── runners/
│       ├── codex.mjs                    # OpenAI Codex CLI adapter (ready)
│       ├── deepseek-harness.mjs         # DeepSeek Harness adapter (planned stub)
│       └── grok-build.mjs               # Grok Build adapter (planned stub)
└── tests/
    ├── state.test.mjs
    ├── codex-runner.test.mjs
    └── cli.test.mjs
```

---

## Skills It Builds On

`cross-model-loop` delegates engineering mechanics to dedicated skills rather than duplicating their rules:

- **Core**: `code-review-and-quality` (self-review and independent review) and `github-push` (atomic commit creation and authorized merge/push).
- **Conditional**: `write-notes-like-deepseek` (attached when the host repo maintains decision notes or the batch introduces a non-trivial design/behavior change).
- **Task-driven**: optional skills such as `diagnosing-bugs`, `api-and-interface-design`, and `documentation-and-adrs` listed in [`references/skills.md`](references/skills.md).

## Extending to DeepSeek Harness / Grok Build

Adapter stubs are already registered at:
- `scripts/runners/deepseek-harness.mjs` (`DEEPSEEK_HARNESS_BIN`)
- `scripts/runners/grok-build.mjs` (`GROK_BUILD_BIN`)

Follow the adapter contract and checklist in [`references/runners.md`](references/runners.md) to wire non-interactive CLI flags, read-only vs. writable sandboxing, and thread ID extraction without changing `SKILL.md` or `scripts/cml.mjs`.

---

## Security & Privacy Guarantees

- Never reads or prints runner authentication files (e.g. `~/.codex/auth.json`, `.sandbox-secrets`).
- Never writes state files inside target repositories (state lives in OS `TEMP`, keyed by SHA-256 of the normalized worktree root path).
- Defaults `--mode exec` to `workspace-write` (keeping `.git` metadata read-only in Codex CLI) and rejects conflicting sandbox/approval flags in passthrough `extraArgs`; elevated `--sandbox danger-full-access` requires explicit selection and never auto-escalates.
- Never uses `shell: true` when passing prompts to external CLIs.
- Keeps Git write operations, merges, pushes, and deployments under primary-agent control and explicit user authorization.
