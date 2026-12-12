# cross-model-loop

A reusable Agent Skill and zero-dependency Node.js CLI wrapper for **cross-model / dual-agent engineering collaboration**:

```text
Primary Agent (Reviewer / Integrator)
   │
   ├─ 1. Read-only alignment  ──► External Runner (discuss / read-only)
   ├─ 2. Branch implementation ──► External Runner (exec / writable, local commit only)
   ├─ 3. Independent full review & verification (Primary Agent re-runs checks)
   ├─ 4. Bounded rework loop (blocking findings only, max 3 rounds; non-blocking items ride along)
   └─ 5. --no-ff merge, push, close issue, update cross-session handoff state
```

Designed to work with **OpenAI Codex CLI** out of the box and structured with a clean runner registry so **DeepSeek Harness**, **Grok Build**, or other CLI coding agents can plug into the same workflow without rewriting the SOP.

---

## Why this exists

Running two heterogeneous coding agents together across multi-batch bugfixes catches real defects that a single model misses—but raw CLI orchestration hits the same operational traps over and over:

| Operational trap | How `cross-model-loop` solves it |
| --- | --- |
| Windows Store Appx upgrades silently change `codex.exe` paths | Dynamically resolves `CODEX_BIN` -> `PATH` -> `Get-AppxPackage OpenAI.Codex` on every run |
| Sticky `read-only` sandbox after a discussion turn breaks `exec resume` | Exposes semantic `--mode discuss` / `--mode exec` and passes explicit sandbox flags on every turn |
| Desktop app holds a writer lock (`code -32600`) on the active thread | Never deletes `.lock` files; automatically retries via `exec fork` and records the new thread ID |
| Switching models inside one thread trashes prompt prefix caching | Tracks `(runner, model, threadId)` per repo and automatically opens a clean thread on model/runner switch |
| Shell quoting/backticks in prompt strings create stray files in repos | Spawns binaries with `shell: false` and pipes prompts exclusively over `stdin` |
| Multi-session handoffs lose track of batch queue and thread IDs | Stores a lightweight per-repo JSON handoff state card in OS `TEMP` (never dirties the repo) |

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

# 3. Check or update per-repo cross-session handoff state (stored in OS TEMP)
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

# 5. Run a writable implementation or rework turn (explicitly overrides sticky read-only)
node scripts/cml.mjs run \
  --cwd /path/to/repo \
  --runner codex \
  --mode exec \
  --model <model-slug> \
  --reasoning high \
  --branch feat/batch-1 \
  --prompt-file /tmp/exec-prompt.md \
  --json
```

### Session policy (`--session`)

- `auto` (default): resumes the repo's saved thread when `runner` and `model` match; automatically starts a fresh thread when `runner` or `model` changes to keep prefix cache hit rates high.
- `new`: always starts a fresh thread (use when starting an unrelated major task series).
- `resume`: explicitly resumes a thread (refuses cross-model resume unless `--allow-model-switch-resume` is passed).
- `fork`: forks an existing thread into a new thread ID.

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
│   ├── skills.md                        # Default toolchain detail & optional-skill triggers
│   └── prompt-templates.md              # Discuss / exec / rework prompt skeletons
├── scripts/
│   ├── cml.mjs                          # Unified CLI entrypoint
│   ├── lib/
│   │   ├── exec-utils.mjs               # Safe spawn (shell: false) & JSONL parsing
│   │   ├── registry.mjs                 # Runner registry
│   │   └── state.mjs                    # OS-TEMP per-repo handoff state & session planner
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

Every batch names three skills: `code-review-and-quality` for the self-review and the second review, `github-push` for atomic local commits and the final merge, and `write-notes-like-deepseek` for decision notes. The behavior is mandatory and the skill is the default implementation, so a missing one is replaced by doing the same by hand. Other skills are attached per batch; the candidates and their triggers are in [`references/skills.md`](references/skills.md).

## Extending to DeepSeek Harness / Grok Build

Adapter stubs are already registered at:
- `scripts/runners/deepseek-harness.mjs` (`DEEPSEEK_HARNESS_BIN`)
- `scripts/runners/grok-build.mjs` (`GROK_BUILD_BIN`)

Follow the adapter contract and checklist in [`references/runners.md`](references/runners.md) to wire non-interactive CLI flags, read-only vs. writable sandboxing, and thread ID extraction without changing `SKILL.md` or `scripts/cml.mjs`.

---

## Security & Privacy Guarantees

- Never reads or prints runner authentication files (e.g. `~/.codex/auth.json`, `.sandbox-secrets`).
- Never writes state files inside target repositories (state lives in OS `TEMP`, keyed by SHA-256 of the normalized repo path).
- Never uses `shell: true` when passing prompts to external CLIs.
- Never merges, pushes, or deploys from inside the external runner; integration remains an explicit primary-agent gate.
