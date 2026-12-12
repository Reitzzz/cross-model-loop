import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findOnPath, parseJsonLines, spawnCollect } from '../lib/exec-utils.mjs';

const WRITE_LOCK_PATTERNS = [
  /already has an active writer/i,
  /thread-store conflict/i,
  /\bcode\s*-32600\b/i,
];

const WINDOWS_SETUP_PATTERNS = [
  ['setup_required', /\bsandbox setup required\s*:/i],
  ['helper_incomplete', /\borchestrator_helper_incomplete\b/i],
  ['helper_launch_failed', /\borchestrator_helper_launch_failed\b/i],
  ['helper_launch_canceled', /\borchestrator_helper_launch_canceled\b/i],
  ['helper_failed', /\bwindows sandbox\s*:\s*helper_failed\b/i],
  ['elevation_required', /codex-windows-sandbox-setup[^\r\n]*(?:error 740|elevation required)/i],
];

function classifyWindowsSetupFailure(stderr, events) {
  const diagnostics = [
    { source: 'stderr', message: stderr },
    ...events.flatMap((event) => {
      if (event?.type === 'error') return [{ source: 'error', message: event.message }];
      if (event?.type === 'turn.failed') return [{ source: 'turn.failed', message: event.error?.message }];
      return [];
    }),
  ].filter(({ message }) => typeof message === 'string');
  for (const [reason, pattern] of WINDOWS_SETUP_PATTERNS) {
    const match = diagnostics.find(({ message }) => pattern.test(message));
    if (match) return { reason, ...match };
  }
  return null;
}

async function readCodexVersion(binary, env) {
  try {
    const result = await spawnCollect(binary, ['--version'], { env, timeoutMs: 10000 });
    return result.exitCode === 0 ? result.stdout.trim() || result.stderr.trim() || null : null;
  } catch {
    return null;
  }
}

export function getCodexHome(env = process.env) {
  if (env.CODEX_HOME) return path.resolve(env.CODEX_HOME);
  return path.join(os.homedir(), '.codex');
}

export async function resolveWindowsAppxCodex(env = process.env) {
  if (process.platform !== 'win32') return null;
  const psCommand =
    '(Get-AppxPackage OpenAI.Codex | Select-Object -First 1).InstallLocation';
  try {
    const res = await spawnCollect(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psCommand],
      { env, timeoutMs: 10000 },
    );
    if (res.exitCode !== 0) return null;
    const installDir = res.stdout.trim().split(/\r?\n/).filter(Boolean)[0];
    if (!installDir) return null;
    const candidate = path.join(installDir, 'app', 'resources', 'codex.exe');
    return fs.existsSync(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

export async function resolveCodexBinary(env = process.env) {
  if (env.CODEX_BIN) {
    const explicit = path.resolve(env.CODEX_BIN);
    if (!fs.existsSync(explicit)) {
      throw new Error(`CODEX_BIN does not exist: ${explicit}`);
    }
    return { path: explicit, source: 'CODEX_BIN' };
  }

  const onPath = await findOnPath('codex', env);
  if (onPath) {
    return { path: onPath, source: 'PATH' };
  }

  const appx = await resolveWindowsAppxCodex(env);
  if (appx) {
    return { path: appx, source: 'WindowsAppx(OpenAI.Codex)' };
  }

  return null;
}

/**
 * Read-only lookup of ~/.codex/models_cache.json.
 * Never reads auth.json or .sandbox-secrets.
 */
export function readCodexModelsCache(env = process.env) {
  const cachePath = path.join(getCodexHome(env), 'models_cache.json');
  if (!fs.existsSync(cachePath)) {
    return { exists: false, cachePath, models: [] };
  }
  const raw = fs.readFileSync(cachePath, 'utf8');
  const data = JSON.parse(raw);
  const rawModels = Array.isArray(data?.models) ? data.models : [];
  const models = rawModels
    .filter((item) => item && typeof item.slug === 'string')
    .map((item) => ({
      slug: item.slug,
      displayName: item.display_name || item.slug,
      defaultReasoningLevel: item.default_reasoning_level || null,
      reasoningLevels: Array.isArray(item.supported_reasoning_levels)
        ? item.supported_reasoning_levels
            .map((entry) => (typeof entry === 'string' ? entry : entry?.effort))
            .filter(Boolean)
        : [],
      visibility: item.visibility || null,
    }));
  return { exists: true, cachePath, models };
}

export function isWriteLockConflict(text) {
  if (!text) return false;
  return WRITE_LOCK_PATTERNS.some((pattern) => pattern.test(text));
}

export function extractThreadIdFromEvents(events, fallback = null) {
  for (const event of events) {
    if (typeof event?.thread_id === 'string' && event.thread_id) {
      return event.thread_id;
    }
    if (typeof event?.session_id === 'string' && event.session_id) {
      return event.session_id;
    }
    if (typeof event?.thread?.id === 'string' && event.thread.id) {
      return event.thread.id;
    }
  }
  return fallback;
}

export function extractLastMessageFromEvents(events) {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const ev = events[i];
    if (ev?.type === 'item.completed' && ev?.item?.type === 'agent_message') {
      if (typeof ev.item.text === 'string' && ev.item.text.trim()) {
        return ev.item.text;
      }
    }
    if (typeof ev?.last_agent_message === 'string' && ev.last_agent_message.trim()) {
      return ev.last_agent_message;
    }
  }
  return '';
}

const RESERVED_SANDBOX_FLAGS = new Set([
  '-s',
  '--sandbox',
  '-a',
  '--ask-for-approval',
  '--dangerously-bypass-approvals-and-sandbox',
  '--full-auto',
  '--approve-for-me',
]);

const RESERVED_SANDBOX_CONFIG_KEYS = new Set([
  'sandbox_mode',
  'approval_policy',
]);

function assertSafeExtraArgs(extraArgs) {
  if (!Array.isArray(extraArgs) || extraArgs.length === 0) return;

  for (let i = 0; i < extraArgs.length; i += 1) {
    const raw = String(extraArgs[i]);
    const eq = raw.indexOf('=');
    const flag = eq === -1 ? raw : raw.slice(0, eq);

    if (RESERVED_SANDBOX_FLAGS.has(flag)) {
      throw new Error(
        `Conflicting extraArg "${raw}": sandbox and approval flags are managed by cml. Use --sandbox <policy> instead.`,
      );
    }

    if (flag === '-c' || flag === '--config') {
      const value = eq === -1 ? extraArgs[i + 1] : raw.slice(eq + 1);
      if (value !== undefined) {
        const key = String(value).split('=')[0].trim().toLowerCase();
        if (RESERVED_SANDBOX_CONFIG_KEYS.has(key)) {
          throw new Error(
            `Conflicting extraArg "${raw}${eq === -1 ? ` ${value}` : ''}": ${key} is managed by cml. Use --sandbox <policy> instead.`,
          );
        }
      }
      if (eq === -1) {
        i += 1;
      }
    }
  }
}

/**
 * Build argv for `codex exec` / `codex exec resume` / `codex exec fork`.
 *
 * Always emits explicit `sandbox_mode` and `approval_policy` on every turn so
 * a previous `discuss` (read-only) turn can never silently lock a subsequent
 * `exec` (writable) resume turn.
 */
export function buildCodexArgs({
  action = 'new',
  mode = 'discuss',
  sandbox = null,
  threadId = null,
  model = null,
  reasoningEffort = null,
  outputFile = null,
  cwd = null,
  skipGitRepoCheck = false,
  extraArgs = [],
}) {
  if (mode !== 'discuss' && mode !== 'exec') {
    throw new Error(`Invalid mode "${mode}". Expected "discuss" or "exec".`);
  }
  if (!['new', 'resume', 'fork'].includes(action)) {
    throw new Error(`Invalid action "${action}". Expected "new", "resume", or "fork".`);
  }
  if ((action === 'resume' || action === 'fork') && !threadId) {
    throw new Error(`Action "${action}" requires a threadId.`);
  }

  assertSafeExtraArgs(extraArgs);

  const sandboxMode =
    mode === 'discuss'
      ? 'read-only'
      : sandbox || 'workspace-write';

  const args = ['exec'];
  if (action === 'resume') args.push('resume');
  if (action === 'fork') args.push('fork');

  if (action === 'new' && cwd) {
    args.push('-C', cwd);
  }

  if (model) {
    args.push('-m', model);
  }
  if (reasoningEffort) {
    args.push('-c', `model_reasoning_effort=${reasoningEffort}`);
  }

  args.push('-c', `sandbox_mode=${sandboxMode}`);
  args.push('-c', 'approval_policy=never');

  if (skipGitRepoCheck) {
    args.push('--skip-git-repo-check');
  }

  args.push('--json');

  if (outputFile) {
    args.push('-o', outputFile);
  }

  if (Array.isArray(extraArgs) && extraArgs.length > 0) {
    args.push(...extraArgs);
  }

  if (action === 'resume' || action === 'fork') {
    args.push(threadId);
  }

  // Always read prompt from stdin to eliminate shell quoting/backtick hazards.
  args.push('-');

  return args;
}

function validateModelAgainstCache(model, reasoningEffort, env) {
  if (!model) return;
  const cache = readCodexModelsCache(env);
  if (!cache.exists || cache.models.length === 0) return;
  const found = cache.models.find((m) => m.slug === model);
  if (!found) {
    const slugs = cache.models.map((m) => m.slug).join(', ');
    throw new Error(
      `Model "${model}" not found in ${cache.cachePath}. Available slugs: ${slugs}. Pass --skip-model-check to bypass.`,
    );
  }
  if (
    reasoningEffort &&
    found.reasoningLevels.length > 0 &&
    !found.reasoningLevels.includes(reasoningEffort)
  ) {
    throw new Error(
      `Reasoning effort "${reasoningEffort}" is not listed for "${model}". Supported: ${found.reasoningLevels.join(', ')}. Pass --skip-model-check to bypass.`,
    );
  }
}

export const codexRunner = {
  id: 'codex',
  displayName: 'OpenAI Codex CLI',
  status: 'ready',
  envVar: 'CODEX_BIN',

  async doctor({ env = process.env } = {}) {
    const resolved = await resolveCodexBinary(env);
    const cache = readCodexModelsCache(env);
    if (!resolved) {
      return {
        ok: false,
        runner: 'codex',
        binary: null,
        source: null,
        version: null,
        cliCheck: 'not_found',
        sandboxCheck: 'not_checked',
        modelsCache: {
          exists: cache.exists,
          path: cache.cachePath,
          count: cache.models.length,
        },
        message:
          'Could not locate codex binary via CODEX_BIN, PATH, or Windows OpenAI.Codex Appx package.',
      };
    }

    const version = await readCodexVersion(resolved.path, env);

    return {
      ok: true,
      runner: 'codex',
      binary: resolved.path,
      source: resolved.source,
      version,
      cliCheck: version ? 'version_ok' : 'version_unavailable',
      sandboxCheck: 'not_checked',
      modelsCache: {
        exists: cache.exists,
        path: cache.cachePath,
        count: cache.models.length,
      },
    };
  },

  async listModels({ env = process.env } = {}) {
    const cache = readCodexModelsCache(env);
    return {
      ok: cache.exists,
      runner: 'codex',
      source: cache.cachePath,
      models: cache.models,
      message: cache.exists
        ? undefined
        : `Codex models cache not found at ${cache.cachePath}.`,
    };
  },

  async run(request) {
    const {
      cwd,
      prompt,
      mode = 'discuss',
      sandbox = null,
      action = 'new',
      threadId = null,
      model = null,
      reasoningEffort = null,
      autoFork = true,
      skipModelCheck = false,
      skipGitRepoCheck = false,
      rawSetupDiagnostic = false,
      outputFile = null,
      timeoutMs = 0,
      extraArgs = [],
      env = process.env,
    } = request;

    if (!prompt || !prompt.trim()) {
      throw new Error('Prompt is empty. Pass --prompt, --prompt-file, or pipe via stdin.');
    }

    if (!skipModelCheck) {
      validateModelAgainstCache(model, reasoningEffort, env);
    }

    const resolved = await resolveCodexBinary(env);
    if (!resolved) {
      throw new Error(
        'Codex CLI binary not found. Set CODEX_BIN, add codex to PATH, or install OpenAI.Codex.',
      );
    }

    const tempOutputFile = path.join(
      os.tmpdir(),
      `cml-codex-out-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.txt`,
    );

    const invokeOnce = async (effectiveAction, targetThreadId) => {
      if (fs.existsSync(tempOutputFile)) {
        fs.unlinkSync(tempOutputFile);
      }
      const args = buildCodexArgs({
        action: effectiveAction,
        mode,
        sandbox,
        threadId: targetThreadId,
        model,
        reasoningEffort,
        outputFile: tempOutputFile,
        cwd,
        skipGitRepoCheck,
        extraArgs,
      });
      const proc = await spawnCollect(resolved.path, args, {
        cwd,
        env,
        stdinText: prompt,
        timeoutMs,
      });
      const events = parseJsonLines(proc.stdout);
      const discoveredThreadId = extractThreadIdFromEvents(
        events,
        effectiveAction === 'resume' ? targetThreadId : null,
      );
      let lastMessage = '';
      if (fs.existsSync(tempOutputFile)) {
        lastMessage = fs.readFileSync(tempOutputFile, 'utf8').trim();
      }
      if (!lastMessage) {
        lastMessage = extractLastMessageFromEvents(events).trim();
      }
      const setupFailure = proc.exitCode !== 0
        ? classifyWindowsSetupFailure(proc.stderr, events)
        : null;
      return { proc, discoveredThreadId, lastMessage, setupFailure };
    };

    try {
      let attempt = await invokeOnce(action, threadId);
      let effectiveAction = action;
      let forkedFrom = action === 'fork' ? threadId : null;

      if (
        attempt.proc.exitCode !== 0 &&
        action === 'resume' &&
        autoFork &&
        !attempt.setupFailure &&
        isWriteLockConflict(`${attempt.proc.stderr}\n${attempt.proc.stdout}`)
      ) {
        forkedFrom = threadId;
        effectiveAction = 'fork';
        attempt = await invokeOnce('fork', threadId);
      }

      const ok = attempt.proc.exitCode === 0 && !attempt.proc.timedOut;
      let persistedOutputFile = null;
      if (ok && outputFile) {
        const outputContent = fs.existsSync(tempOutputFile)
          ? fs.readFileSync(tempOutputFile, 'utf8')
          : attempt.lastMessage;
        if (outputContent) {
          fs.mkdirSync(path.dirname(outputFile), { recursive: true });
          const stagedOutputFile = `${outputFile}.${process.pid}.${Date.now()}.tmp`;
          try {
            fs.writeFileSync(stagedOutputFile, outputContent, 'utf8');
            fs.renameSync(stagedOutputFile, outputFile);
            persistedOutputFile = outputFile;
          } catch (err) {
            if (fs.existsSync(stagedOutputFile)) {
              try {
                fs.unlinkSync(stagedOutputFile);
              } catch {
                // Best-effort temp cleanup.
              }
            }
            throw err;
          }
        }
      }

      return {
        ok,
        runner: 'codex',
        binary: resolved.path,
        binarySource: resolved.source,
        ...(attempt.setupFailure ? {
          diagnostic: {
            kind: 'windows_sandbox_setup',
            reason: attempt.setupFailure.reason,
            source: attempt.setupFailure.source,
            ...(rawSetupDiagnostic === true && attempt.setupFailure.source !== 'stderr' ? {
              rawMessage: attempt.setupFailure.message.replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ').trim().slice(0, 800),
            } : {}),
            message: 'Codex reported a Windows sandbox setup error. Run cml doctor separately to check the CLI version. cml did not retry setup or change permissions.',
          },
        } : {}),
        mode,
        action: effectiveAction,
        forkedFrom,
        threadId: attempt.discoveredThreadId,
        model,
        reasoningEffort,
        exitCode: attempt.proc.exitCode,
        timedOut: attempt.proc.timedOut,
        lastMessage: attempt.lastMessage,
        stderr: attempt.proc.stderr.trim(),
        outputFile: persistedOutputFile,
      };
    } finally {
      if (fs.existsSync(tempOutputFile)) {
        try {
          fs.unlinkSync(tempOutputFile);
        } catch {
          // Best-effort temp cleanup.
        }
      }
    }
  },
};
