# Runner Adapters Reference

`cross-model-loop` separates the collaboration workflow (`SKILL.md`, `scripts/lib/state.mjs`, `scripts/cml.mjs`) from individual external coding-agent CLIs (`scripts/runners/*.mjs`).

## Supported & Planned Runners

| Runner ID | Target Tool | Status | Binary Override Env |
| --- | --- | --- | --- |
| `codex` | OpenAI Codex CLI | `ready` | `CODEX_BIN` |
| `deepseek-harness` | DeepSeek Harness | `planned` (stub) | `DEEPSEEK_HARNESS_BIN` |
| `grok-build` | Grok Build | `planned` (stub) | `GROK_BUILD_BIN` |

Run `node scripts/cml.mjs runners` to inspect the active registry.

---

## 1. Codex CLI (`scripts/runners/codex.mjs`)

### Binary discovery order

1. `CODEX_BIN` environment variable (fails fast if set to a missing path).
2. `codex` on `PATH` (`where.exe` on Windows, `which` on Unix).
3. Windows Microsoft Store Appx fallback: queries `(Get-AppxPackage OpenAI.Codex | Select-Object -First 1).InstallLocation` and checks `app\resources\codex.exe`. This tracks silent Store upgrades automatically without hardcoding package version directories.

### Hard-won CLI pitfalls handled automatically

1. **Explicit `sandbox_mode` and passthrough guard on every turn**:
   A prior `discuss` turn passing `-c sandbox_mode=read-only` persists read-only policy into the thread. Every `cml.mjs run` invocation therefore emits explicit `-c sandbox_mode=... -c approval_policy=never` on **every** turn (`read-only` for `discuss`, `workspace-write` by default or an explicit `--sandbox` override for `exec`), and rejects conflicting sandbox/approval flags passed via `-- <extraArgs>`. Because Codex `workspace-write` keeps `.git` metadata read-only (including worktree `.git` pointers), the primary agent owns Git write operations by default; pass `--sandbox danger-full-access` only for an explicitly authorized high-privilege turn and never escalate automatically on command failure.
2. **Active writer-lock conflict (`-32600`)**:
   If Codex Desktop has the thread open, `codex exec resume <id>` fails with `thread-store conflict: thread <id> already has an active writer (code -32600)`. Never delete `.lock` files. By default (`autoFork: true`), `codex.mjs` retries once with `codex exec fork <id>`, preserves full history under a new thread ID, and updates the repo handoff state automatically.
3. **Shell quoting & backtick file creation**:
   `codex exec`, `exec resume`, and `exec fork` all accept `-` to read the prompt from `stdin`. `cml.mjs` spawns the binary directly (`shell: false`) and pipes the prompt through `stdin`, preventing shell expansion bugs in Git Bash / cmd.exe / POSIX shells.
4. **Model cache validation & privacy boundary**:
   `listModels()` reads only `$CODEX_HOME/models_cache.json` (default `~/.codex/models_cache.json`) to validate model slugs and reasoning levels. It never opens `auth.json`, `.sandbox-secrets`, or token files.

---

## 2. Adding or Wiring a New Runner (`deepseek-harness`, `grok-build`, etc.)

Each runner module in `scripts/runners/<id>.mjs` exports an object conforming to this contract:

```js
export const myRunner = {
  id: 'my-runner',
  displayName: 'My Runner',
  status: 'ready', // 'ready' | 'planned'
  envVar: 'MY_RUNNER_BIN',

  async doctor({ env }) {
    // Return { ok: boolean, runner, binary, source, version, message? }
  },

  async listModels({ env }) {
    // Return { ok: boolean, runner, source, models: [{ slug, displayName, defaultReasoningLevel, reasoningLevels }] }
  },

  async run(request) {
    // request: { cwd, prompt, mode ('discuss'|'exec'), sandbox, action ('new'|'resume'|'fork'),
    //            threadId, model, reasoningEffort, autoFork, skipModelCheck,
    //            skipGitRepoCheck, outputFile, timeoutMs, extraArgs, env }
    // Return:  { ok, runner, binary, binarySource, mode, action, forkedFrom,
    //            threadId, model, reasoningEffort, exitCode, timedOut,
    //            lastMessage, stderr, outputFile }
  },
};
```

### Checklist when implementing `deepseek-harness.mjs` or `grok-build.mjs`

1. **Non-interactive stdin transport**: Pass prompts via `stdin` or a temp file flag—never via `shell: true`.
2. **Explicit mode mapping**: Map `mode: 'discuss'` strictly to read-only / plan / no-write flags, and `mode: 'exec'` to writable non-interactive execution on every turn (guard against sticky session permissions).
3. **Structured thread ID extraction**: Capture the runner's session/thread identifier from JSON/JSONL output so `scripts/lib/state.mjs` can reuse same-model sessions and isolate cross-model switches.
4. **Lock or concurrency recovery**: If the runner has a desktop/daemon session lock error, map it cleanly to `fork` or a clear actionable error rather than deleting lock files.
5. **Credential isolation**: Never read, log, or echo API keys or session secrets in `doctor()` / `listModels()` / `run()`.
6. **Tests**: Add unit tests in `tests/` covering argument construction, mode enforcement, output parsing, and stub-binary execution, then switch `status` from `'planned'` to `'ready'` and register in `scripts/lib/registry.mjs`.
