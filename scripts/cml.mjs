#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { getRunner, listRunners } from './lib/registry.mjs';
import {
  clearState,
  readState,
  resolveRepoRoot,
  resolveSessionPlan,
  writeState,
} from './lib/state.mjs';

function printHelp() {
  const text = `cross-model-loop (cml) — Multi-runner wrapper & repo handoff state manager

Usage:
  node scripts/cml.mjs runners [--json]
  node scripts/cml.mjs doctor [--runner <id>] [--json]
  node scripts/cml.mjs models [--runner <id>] [--json]
  node scripts/cml.mjs state show [--cwd <dir>] [--json]
  node scripts/cml.mjs state set [--cwd <dir>] [fields...] [--json]
  node scripts/cml.mjs state clear [--cwd <dir>] [--json]
  node scripts/cml.mjs run --mode <discuss|exec> [options]

Run options:
  --runner <id>                 Runner adapter (default: codex)
  --mode <discuss|exec>         discuss = read-only; exec = writable (required)
  --sandbox <policy>            Override exec sandbox (default: workspace-write)
  --session <auto|new|resume|fork>
                                Session policy (default: auto; auto opens a fresh
                                thread when runner or model changes)
  --thread <id>                 Explicit external thread/session id
  --model <slug>                Target model slug
  --reasoning <level>           Reasoning effort (e.g. medium, high, xhigh)
  --prompt <text>               Inline prompt text (still piped via stdin)
  --prompt-file <path>          Read prompt from UTF-8 file (recommended)
  --output-file <path>          Persist runner final message to file
  --cwd <dir>                   Target repository directory (default: cwd)
  --batch <label>               Update handoff state batch label
  --branch <name>               Update handoff state working branch
  --rework-round <n>            Update handoff state rework round counter
  --timeout-ms <ms>             Kill runner after timeout (default: 0 = no limit)
  --no-auto-fork                Disable automatic fork on writer-lock conflict
  --allow-model-switch-resume   Allow resuming a thread across different models
  --skip-model-check            Skip local model-cache validation
  --skip-git-repo-check         Allow running outside a Git repository
  --no-state-update             Do not update the repo handoff state file
  --raw-setup-diagnostic        Include setup error detail from a structured event; may be sensitive
  --json                        Emit machine-readable JSON output

State set fields:
  --runner <id> --model <slug> --reasoning <level> --thread <id>
  --batch <label> --branch <name> --status <state> --rework-round <n>
  --max-rework-rounds <n> --queue <a,b,c> --pause-reason <text> --notes <text>
`;
  process.stdout.write(text);
}

function parseArgv(argv) {
  const positionals = [];
  const flags = {};
  const extraArgs = [];
  let passthrough = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (passthrough) {
      extraArgs.push(token);
      continue;
    }
    if (token === '--') {
      passthrough = true;
      continue;
    }
    if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      if (eq !== -1) {
        const key = token.slice(2, eq);
        const value = token.slice(eq + 1);
        flags[key] = value;
        continue;
      }
      const key = token.slice(2);
      const booleanFlags = new Set([
        'json',
        'help',
        'no-auto-fork',
        'allow-model-switch-resume',
        'skip-model-check',
        'skip-git-repo-check',
        'no-state-update',
        'raw-setup-diagnostic',
      ]);
      if (booleanFlags.has(key)) {
        flags[key] = true;
      } else {
        const next = argv[i + 1];
        if (next === undefined) {
          throw new Error(`Flag --${key} expects a value.`);
        }
        flags[key] = next;
        i += 1;
      }
      continue;
    }
    if (token === '-h') {
      flags.help = true;
      continue;
    }
    positionals.push(token);
  }

  return { positionals, flags, extraArgs };
}

function readStdinIfPiped() {
  if (process.stdin.isTTY) return '';
  return fs.readFileSync(0, 'utf8');
}

function emit(payload, asJson, formatter) {
  if (asJson) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return;
  }
  if (formatter) {
    process.stdout.write(`${formatter(payload)}\n`);
    return;
  }
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}

async function handleRunners(flags) {
  const runners = listRunners();
  emit({ ok: true, runners }, Boolean(flags.json), ({ runners: list }) =>
    list
      .map((r) => `${r.id.padEnd(18)} [${r.status}]  ${r.displayName} (${r.envVar})`)
      .join('\n'),
  );
}

async function handleDoctor(flags) {
  const runnerId = flags.runner || 'codex';
  const runner = getRunner(runnerId);
  const report = await runner.doctor();
  emit(report, Boolean(flags.json), (r) => {
    const lines = [
      `runner: ${r.runner}`,
      `ok: ${r.ok}`,
      `binary: ${r.binary || '(not found)'}${r.source ? ` [${r.source}]` : ''}`,
    ];
    if (r.version) lines.push(`version: ${r.version}`);
    if (r.cliCheck) lines.push(`CLI check: ${r.cliCheck}`);
    if (r.sandboxCheck) lines.push(`sandbox: ${r.sandboxCheck === 'not_checked' ? 'not checked (doctor does not start the sandbox)' : r.sandboxCheck}`);
    if (r.modelsCache) {
      lines.push(
        `modelsCache: ${r.modelsCache.exists ? `${r.modelsCache.count} models` : 'missing'} (${r.modelsCache.path})`,
      );
    }
    if (r.message) lines.push(`note: ${r.message}`);
    return lines.join('\n');
  });
  if (!report.ok) process.exitCode = 1;
}

async function handleModels(flags) {
  const runnerId = flags.runner || 'codex';
  const runner = getRunner(runnerId);
  const res = await runner.listModels();
  emit(res, Boolean(flags.json), (r) => {
    if (!r.ok) return r.message || `No models found for ${r.runner}.`;
    const header = `source: ${r.source}\n`;
    const rows = r.models.map((m) => {
      const levels = m.reasoningLevels?.length ? m.reasoningLevels.join(',') : '-';
      return `${m.slug.padEnd(28)} default=${m.defaultReasoningLevel || '-'}  levels=[${levels}]`;
    });
    return header + rows.join('\n');
  });
  if (!res.ok) process.exitCode = 1;
}

async function handleState(subcommand, flags) {
  const cwd = flags.cwd ? path.resolve(flags.cwd) : process.cwd();
  const repoRoot = resolveRepoRoot(cwd);

  if (!subcommand || subcommand === 'show') {
    const result = readState(repoRoot);
    emit(result, Boolean(flags.json));
    return;
  }

  if (subcommand === 'clear') {
    const result = clearState(repoRoot);
    emit(result, Boolean(flags.json), (r) =>
      r.cleared ? `Cleared state: ${r.statePath}` : `No state file at: ${r.statePath}`,
    );
    return;
  }

  if (subcommand === 'set') {
    const patch = {};
    if (flags.runner !== undefined) patch.runner = flags.runner;
    if (flags.model !== undefined) patch.model = flags.model || null;
    if (flags.reasoning !== undefined) patch.reasoningEffort = flags.reasoning || null;
    if (flags.thread !== undefined) patch.threadId = flags.thread || null;
    if (flags.batch !== undefined) patch.batch = flags.batch || null;
    if (flags.branch !== undefined) patch.branch = flags.branch || null;
    if (flags.status !== undefined) patch.status = flags.status;
    if (flags['rework-round'] !== undefined) {
      patch.reworkRound = Number.parseInt(flags['rework-round'], 10);
    }
    if (flags['max-rework-rounds'] !== undefined) {
      patch.maxReworkRounds = Number.parseInt(flags['max-rework-rounds'], 10);
    }
    if (flags.queue !== undefined) {
      patch.queue = flags.queue
        ? flags.queue.split(',').map((s) => s.trim()).filter(Boolean)
        : [];
    }
    if (flags['pause-reason'] !== undefined) {
      patch.pauseReason = flags['pause-reason'] || null;
    }
    if (flags.notes !== undefined) {
      patch.notes = flags.notes || null;
    }

    const result = writeState(repoRoot, patch);
    emit(result, Boolean(flags.json));
    return;
  }

  throw new Error(`Unknown state subcommand "${subcommand}". Use show, set, or clear.`);
}

async function handleRun(flags, extraArgs) {
  const mode = flags.mode;
  if (!mode || (mode !== 'discuss' && mode !== 'exec')) {
    throw new Error('Missing or invalid --mode. Specify --mode discuss or --mode exec.');
  }

  const cwd = flags.cwd ? path.resolve(flags.cwd) : process.cwd();
  const repoRoot = resolveRepoRoot(cwd);
  const { statePath, state } = readState(repoRoot);

  const runnerId = flags.runner || state.runner || 'codex';
  const runner = getRunner(runnerId);

  const model = flags.model !== undefined ? flags.model : state.model;
  const reasoningEffort =
    flags.reasoning !== undefined ? flags.reasoning : state.reasoningEffort;

  const plan = resolveSessionPlan({
    requestedSession: flags.session || 'auto',
    requestedThreadId: flags.thread || null,
    runner: runnerId,
    model,
    state,
    allowModelSwitchResume: Boolean(flags['allow-model-switch-resume']),
  });

  let prompt = '';
  if (flags['prompt-file']) {
    prompt = fs.readFileSync(path.resolve(flags['prompt-file']), 'utf8');
  } else if (flags.prompt !== undefined) {
    prompt = String(flags.prompt);
  } else {
    prompt = readStdinIfPiped();
  }

  if (!prompt.trim()) {
    throw new Error('No prompt supplied. Use --prompt-file <path>, --prompt <text>, or pipe via stdin.');
  }

  const timeoutMs = flags['timeout-ms'] ? Number.parseInt(flags['timeout-ms'], 10) : 0;

  const result = await runner.run({
    cwd,
    prompt,
    mode,
    sandbox: flags.sandbox || null,
    action: plan.action,
    threadId: plan.threadId,
    model,
    reasoningEffort,
    autoFork: !flags['no-auto-fork'],
    skipModelCheck: Boolean(flags['skip-model-check']),
    skipGitRepoCheck: Boolean(flags['skip-git-repo-check']),
    rawSetupDiagnostic: flags['raw-setup-diagnostic'] === true,
    outputFile: flags['output-file'] ? path.resolve(flags['output-file']) : null,
    timeoutMs: Number.isFinite(timeoutMs) ? timeoutMs : 0,
    extraArgs,
  });

  let nextStatePath = statePath;
  if (!flags['no-state-update'] && result.ok) {
    const patch = {
      runner: runnerId,
      model: model || state.model,
      reasoningEffort: reasoningEffort || state.reasoningEffort,
      status: mode === 'discuss' ? 'discussing' : 'implementing',
      pauseReason: null,
    };
    if (result.threadId) {
      patch.threadId = result.threadId;
    } else if (plan.action === 'new') {
      patch.threadId = null;
    }
    if (flags.batch !== undefined) patch.batch = flags.batch;
    if (flags.branch !== undefined) patch.branch = flags.branch;
    if (flags['rework-round'] !== undefined) {
      patch.reworkRound = Number.parseInt(flags['rework-round'], 10);
    }
    const saved = writeState(repoRoot, patch);
    nextStatePath = saved.statePath;
  }

  const payload = {
    ...result,
    plannedAction: plan.action,
    planReason: plan.reason,
    repoRoot,
    statePath: nextStatePath,
  };

  emit(payload, Boolean(flags.json), (p) => {
    const meta = [
      `[cml] runner=${p.runner} mode=${p.mode} action=${p.action}${p.forkedFrom ? ` (forked from ${p.forkedFrom})` : ''} exit=${p.exitCode}`,
      `[cml] thread=${p.threadId || '(unknown)'} model=${p.model || '(default)'} reasoning=${p.reasoningEffort || '(default)'}`,
      `[cml] plan=${p.planReason}`,
      `[cml] state=${p.statePath}`,
    ].join('\n');
    const body = p.diagnostic?.kind === 'windows_sandbox_setup'
      ? [
          p.diagnostic.message,
          `[cml] binary=${p.binary} [${p.binarySource}] reason=${p.diagnostic.reason} source=${p.diagnostic.source}`,
          p.diagnostic.rawMessage,
          p.stderr,
        ].filter(Boolean).join('\n')
      : p.lastMessage || p.stderr || '(no output)';
    return `${meta}\n\n${body}`;
  });

  if (!result.ok) {
    process.exitCode = result.exitCode || 1;
  }
}

async function main() {
  const { positionals, flags, extraArgs } = parseArgv(process.argv.slice(2));
  const [command, subcommand] = positionals;

  if (flags.help || !command || command === 'help') {
    printHelp();
    return;
  }

  switch (command) {
    case 'runners':
      await handleRunners(flags);
      break;
    case 'doctor':
      await handleDoctor(flags);
      break;
    case 'models':
      await handleModels(flags);
      break;
    case 'state':
      await handleState(subcommand, flags);
      break;
    case 'run':
      await handleRun(flags, extraArgs);
      break;
    default:
      throw new Error(`Unknown command "${command}". Run with --help for usage.`);
  }
}

main().catch((err) => {
  const msg = err instanceof Error ? err.message : String(err);
  process.stderr.write(`[cml] error: ${msg}\n`);
  process.exitCode = 1;
});
