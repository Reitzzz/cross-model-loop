import { spawn } from 'node:child_process';

function quoteCmdArg(arg) {
  const str = String(arg);
  if (str === '') return '""';
  if (!/[\s"&|<>^()%!]/.test(str)) return str;
  return `"${str.replace(/"/g, '""')}"`;
}

/**
 * Spawn a child process directly with an argv array (never passing prompts
 * through a shell) and optionally feed UTF-8 text to stdin.
 *
 * Passing prompts via stdin avoids Git Bash / cmd.exe / POSIX shell expansion
 * bugs (such as backticks or `$()` creating stray files in the repo).
 */
export function spawnCollect(command, args, options = {}) {
  const {
    cwd = process.cwd(),
    env = process.env,
    stdinText = undefined,
    timeoutMs = 0,
    onStdoutChunk = null,
    onStderrChunk = null,
  } = options;

  const isWinCmdScript =
    process.platform === 'win32' && /\.(cmd|bat)$/i.test(command);

  const spawnCmd = isWinCmdScript ? (env.ComSpec || 'cmd.exe') : command;
  const spawnArgs = isWinCmdScript
    ? ['/d', '/s', '/c', `"${[quoteCmdArg(command), ...args.map(quoteCmdArg)].join(' ')}"`]
    : args;

  return new Promise((resolve, reject) => {
    const child = spawn(spawnCmd, spawnArgs, {
      cwd,
      env,
      shell: false,
      windowsHide: true,
      windowsVerbatimArguments: isWinCmdScript,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const stdoutChunks = [];
    const stderrChunks = [];
    let settled = false;
    let timedOut = false;
    let timer = null;

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      fn(value);
    };

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGTERM');
        setTimeout(() => {
          if (!settled) child.kill('SIGKILL');
        }, 3000).unref();
      }, timeoutMs);
    }

    child.stdout.on('data', (chunk) => {
      stdoutChunks.push(chunk);
      if (onStdoutChunk) onStdoutChunk(chunk);
    });

    child.stderr.on('data', (chunk) => {
      stderrChunks.push(chunk);
      if (onStderrChunk) onStderrChunk(chunk);
    });

    child.on('error', (err) => {
      finish(reject, err);
    });

    child.on('close', (code, signal) => {
      const stdout = Buffer.concat(stdoutChunks).toString('utf8');
      const stderr = Buffer.concat(stderrChunks).toString('utf8');
      finish(resolve, {
        exitCode: code ?? (timedOut ? 124 : 1),
        signal: signal ?? null,
        timedOut,
        stdout,
        stderr,
      });
    });

    if (stdinText !== undefined && stdinText !== null) {
      child.stdin.on('error', () => {
        // Ignore EPIPE when the child exits before draining stdin.
      });
      child.stdin.end(stdinText, 'utf8');
    } else {
      child.stdin.end();
    }
  });
}

/**
 * Resolve a binary name on PATH without invoking a shell.
 */
export async function findOnPath(binaryName, env = process.env) {
  const probe = process.platform === 'win32' ? 'where.exe' : 'which';
  try {
    const result = await spawnCollect(probe, [binaryName], { env, timeoutMs: 5000 });
    if (result.exitCode !== 0) return null;
    const lines = result.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (process.platform === 'win32') {
      const exe = lines.find((line) => /\.(exe|com)$/i.test(line));
      if (exe) return exe;
      const cmd = lines.find((line) => /\.(cmd|bat)$/i.test(line));
      if (cmd) return cmd;
      return null;
    }
    return lines[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Parse JSONL output line-by-line, ignoring non-JSON diagnostic lines.
 */
export function parseJsonLines(text) {
  const events = [];
  if (!text) return events;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('{') || !line.endsWith('}')) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      // Ignore partial or malformed lines.
    }
  }
  return events;
}
