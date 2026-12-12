import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const STATE_SCHEMA_VERSION = 1;

/**
 * Normalize a workspace path so hashes stay stable across Windows drive casing
 * and trailing separators.
 */
export function normalizeRepoKey(repoPath) {
  const resolved = path.resolve(repoPath);
  const stripped = resolved.replace(/[\\/]+$/, '') || resolved;
  return process.platform === 'win32' ? stripped.toLowerCase() : stripped;
}

/**
 * Resolve git top-level directory when available; otherwise fall back to cwd.
 */
export function resolveRepoRoot(cwd = process.cwd()) {
  const abs = path.resolve(cwd);
  try {
    const out = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd: abs,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    }).trim();
    if (out) return path.resolve(out);
  } catch {
    // Non-git directory is still supported.
  }
  return abs;
}

export function getStateDir(overrideDir) {
  if (overrideDir) return path.resolve(overrideDir);
  if (process.env.CML_STATE_DIR) return path.resolve(process.env.CML_STATE_DIR);
  return path.join(os.tmpdir(), 'cross-model-loop', 'state');
}

export function getStatePath(repoRoot, stateDir) {
  const key = normalizeRepoKey(repoRoot);
  const hash = crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
  const baseName = path
    .basename(repoRoot)
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'repo';
  return path.join(getStateDir(stateDir), `${baseName}-${hash}.json`);
}

export function createEmptyState(repoRoot) {
  return {
    schemaVersion: STATE_SCHEMA_VERSION,
    repoRoot: path.resolve(repoRoot),
    runner: 'codex',
    model: null,
    reasoningEffort: null,
    threadId: null,
    batch: null,
    branch: null,
    status: 'idle',
    reworkRound: 0,
    maxReworkRounds: 3,
    queue: [],
    pauseReason: null,
    notes: null,
    updatedAt: null,
  };
}

export function readState(repoRoot, options = {}) {
  const statePath = getStatePath(repoRoot, options.stateDir);
  if (!fs.existsSync(statePath)) {
    return {
      exists: false,
      statePath,
      state: createEmptyState(repoRoot),
    };
  }
  const raw = fs.readFileSync(statePath, 'utf8');
  const parsed = JSON.parse(raw);
  return {
    exists: true,
    statePath,
    state: {
      ...createEmptyState(repoRoot),
      ...parsed,
      repoRoot: path.resolve(repoRoot),
    },
  };
}

export function writeState(repoRoot, patch, options = {}) {
  const { statePath, state: current } = readState(repoRoot, options);
  const next = {
    ...current,
    ...patch,
    schemaVersion: STATE_SCHEMA_VERSION,
    repoRoot: path.resolve(repoRoot),
    updatedAt: new Date().toISOString(),
  };
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  const tempPath = `${statePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tempPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  fs.renameSync(tempPath, statePath);
  return { statePath, state: next };
}

export function clearState(repoRoot, options = {}) {
  const statePath = getStatePath(repoRoot, options.stateDir);
  if (fs.existsSync(statePath)) {
    fs.unlinkSync(statePath);
    return { cleared: true, statePath };
  }
  return { cleared: false, statePath };
}

/**
 * Decide whether the next runner call should start a fresh session, resume, or fork.
 *
 * Key cache-protection rule:
 * Switching runner or model starts a fresh thread by default instead of resuming
 * a thread written by a different model, preventing cross-model prefix-cache misses.
 */
export function resolveSessionPlan({
  requestedSession = 'auto',
  requestedThreadId = null,
  runner,
  model = null,
  state,
  allowModelSwitchResume = false,
}) {
  const activeThreadId = requestedThreadId || state?.threadId || null;

  if (requestedSession === 'new') {
    return { action: 'new', threadId: null, reason: 'explicit --session new' };
  }

  if (requestedSession === 'fork') {
    if (!activeThreadId) {
      throw new Error('Cannot fork: no threadId provided and none saved in repo state.');
    }
    return { action: 'fork', threadId: activeThreadId, reason: 'explicit --session fork' };
  }

  if (requestedSession === 'resume') {
    if (!activeThreadId) {
      throw new Error('Cannot resume: no threadId provided and none saved in repo state.');
    }
    const runnerChanged = Boolean(state?.runner && runner && state.runner !== runner && !requestedThreadId);
    const modelChanged = Boolean(state?.model && model && state.model !== model && !requestedThreadId);
    if (runnerChanged) {
      throw new Error(
        `Cannot resume saved thread ${activeThreadId}: runner changed (${state.runner} -> ${runner}). Use --session new.`,
      );
    }
    if (modelChanged && !allowModelSwitchResume) {
      throw new Error(
        `Refusing to resume thread ${activeThreadId} across models (${state.model} -> ${model}) to protect prompt cache. Use --session new or pass --allow-model-switch-resume.`,
      );
    }
    return { action: 'resume', threadId: activeThreadId, reason: 'explicit --session resume' };
  }

  // requestedSession === 'auto'
  if (!activeThreadId) {
    return { action: 'new', threadId: null, reason: 'no existing thread in state' };
  }
  if (!requestedThreadId && state?.runner && runner && state.runner !== runner) {
    return {
      action: 'new',
      threadId: null,
      reason: `runner changed (${state.runner} -> ${runner})`,
    };
  }
  if (!requestedThreadId && state?.model && model && state.model !== model && !allowModelSwitchResume) {
    return {
      action: 'new',
      threadId: null,
      reason: `model changed (${state.model} -> ${model}); starting fresh thread for cache health`,
    };
  }
  return { action: 'resume', threadId: activeThreadId, reason: 'reusing same-model thread for prefix cache' };
}
