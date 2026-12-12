import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildCodexArgs,
  codexRunner,
  extractLastMessageFromEvents,
  extractThreadIdFromEvents,
  isWriteLockConflict,
  readCodexModelsCache,
} from '../scripts/runners/codex.mjs';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createFakeCodexBinary(dir, scriptBody) {
  const jsPath = path.join(dir, 'fake-codex.mjs');
  fs.writeFileSync(jsPath, scriptBody, 'utf8');

  if (process.platform === 'win32') {
    const cmdPath = path.join(dir, 'fake-codex.cmd');
    fs.writeFileSync(
      cmdPath,
      `@echo off\r\n"${process.execPath}" "${jsPath}" %*\r\n`,
      'utf8',
    );
    return cmdPath;
  }

  const shPath = path.join(dir, 'fake-codex.sh');
  fs.writeFileSync(
    shPath,
    `#!/bin/sh\nexec "${process.execPath}" "${jsPath}" "$@"\n`,
    'utf8',
  );
  fs.chmodSync(shPath, 0o755);
  return shPath;
}

test('buildCodexArgs: enforces explicit sandbox_mode on every turn and reads prompt from stdin', () => {
  const discussArgs = buildCodexArgs({
    action: 'new',
    mode: 'discuss',
    model: 'demo-model',
    reasoningEffort: 'high',
    outputFile: '/tmp/out.txt',
    cwd: '/tmp/repo',
  });
  assert.equal(discussArgs[0], 'exec');
  assert.ok(discussArgs.includes('-C'));
  assert.ok(discussArgs.includes('sandbox_mode=read-only'));
  assert.ok(discussArgs.includes('approval_policy=never'));
  assert.ok(discussArgs.includes('model_reasoning_effort=high'));
  assert.equal(discussArgs.at(-1), '-');

  const execResumeArgs = buildCodexArgs({
    action: 'resume',
    mode: 'exec',
    threadId: 'thr-123',
    model: 'demo-model',
    outputFile: '/tmp/out.txt',
    cwd: '/tmp/repo',
  });
  assert.deepEqual(execResumeArgs.slice(0, 2), ['exec', 'resume']);
  // resume subcommand must NOT emit -C (uses spawn cwd instead)
  assert.equal(execResumeArgs.includes('-C'), false);
  // Explicitly overrides any sticky read-only sandbox from previous discuss turn
  assert.ok(execResumeArgs.includes('sandbox_mode=workspace-write'));
  assert.equal(execResumeArgs.at(-2), 'thr-123');
  assert.equal(execResumeArgs.at(-1), '-');

  const execNewArgs = buildCodexArgs({
    action: 'new',
    mode: 'exec',
    cwd: '/tmp/repo',
  });
  assert.ok(execNewArgs.includes('sandbox_mode=workspace-write'));

  const execForkOverrideArgs = buildCodexArgs({
    action: 'fork',
    mode: 'exec',
    sandbox: 'danger-full-access',
    threadId: 'thr-123',
    extraArgs: ['--add-dir', '/tmp/shared-cache'],
  });
  assert.deepEqual(execForkOverrideArgs.slice(0, 2), ['exec', 'fork']);
  assert.ok(execForkOverrideArgs.includes('sandbox_mode=danger-full-access'));
  assert.ok(execForkOverrideArgs.includes('--add-dir'));
  assert.equal(execForkOverrideArgs.at(-2), 'thr-123');
  assert.equal(execForkOverrideArgs.at(-1), '-');
});

test('buildCodexArgs: rejects conflicting sandbox or approval extraArgs', () => {
  const conflictingCases = [
    ['-s', 'danger-full-access'],
    ['--sandbox=danger-full-access'],
    ['-a', 'on-request'],
    ['--ask-for-approval=never'],
    ['--dangerously-bypass-approvals-and-sandbox'],
    ['--full-auto'],
    ['--approve-for-me'],
    ['-c', 'sandbox_mode=danger-full-access'],
    ['--config=approval_policy=on-request'],
  ];

  for (const extraArgs of conflictingCases) {
    assert.throws(
      () =>
        buildCodexArgs({
          action: 'new',
          mode: 'exec',
          extraArgs,
        }),
      /Conflicting extraArg/i,
      `Expected conflict rejection for ${JSON.stringify(extraArgs)}`,
    );
  }
});

test('isWriteLockConflict & JSONL parsers handle real lock error and thread events', () => {
  assert.equal(
    isWriteLockConflict(
      'ERROR: thread-store conflict: thread 01a2 already has an active writer (code -32600)',
    ),
    true,
  );
  assert.equal(isWriteLockConflict('normal error: file not found'), false);

  const events = [
    { type: 'thread.started', thread_id: 'thr-new-999' },
    {
      type: 'item.completed',
      item: { type: 'agent_message', text: 'Fallback message from JSONL' },
    },
  ];
  assert.equal(extractThreadIdFromEvents(events), 'thr-new-999');
  assert.equal(extractLastMessageFromEvents(events), 'Fallback message from JSONL');
});

test('readCodexModelsCache: parses slugs and reasoning levels read-only', () => {
  const dir = makeTempDir('cml-codex-home-');
  try {
    fs.writeFileSync(
      path.join(dir, 'models_cache.json'),
      JSON.stringify({
        models: [
          {
            slug: 'demo-model-a',
            display_name: 'Demo Model A',
            default_reasoning_level: 'high',
            supported_reasoning_levels: [
              { effort: 'medium' },
              { effort: 'high' },
              { effort: 'xhigh' },
            ],
            visibility: 'list',
          },
        ],
      }),
      'utf8',
    );
    const cache = readCodexModelsCache({ CODEX_HOME: dir });
    assert.equal(cache.exists, true);
    assert.equal(cache.models.length, 1);
    assert.equal(cache.models[0].slug, 'demo-model-a');
    assert.deepEqual(cache.models[0].reasoningLevels, ['medium', 'high', 'xhigh']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('codexRunner.run: pipes shell-hostile prompt via stdin and auto-forks on writer lock (-32600)', async () => {
  const tmp = makeTempDir('cml-codex-e2e-');
  const repoDir = path.join(tmp, 'repo');
  const codexHome = path.join(tmp, 'codex-home');
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(codexHome, { recursive: true });

  fs.writeFileSync(
    path.join(codexHome, 'models_cache.json'),
    JSON.stringify({
      models: [
        {
          slug: 'demo-model',
          supported_reasoning_levels: [{ effort: 'high' }],
        },
      ],
    }),
    'utf8',
  );

  const fakeBin = createFakeCodexBinary(
    tmp,
    `
import fs from 'node:fs';
const args = process.argv.slice(2);
const stdin = fs.readFileSync(0, 'utf8');
const outIdx = args.indexOf('-o');
const outFile = outIdx !== -1 ? args[outIdx + 1] : null;

if (args[0] === '--version') {
  console.log('codex-cli 0.0.0-stub');
  process.exit(0);
}

if (args[0] === 'exec' && args[1] === 'resume') {
  console.error('thread-store conflict: thread thr-locked already has an active writer (code -32600)');
  process.exit(1);
}

if (args[0] === 'exec' && args[1] === 'fork') {
  console.log(JSON.stringify({ type: 'thread.started', thread_id: 'thr-forked-456' }));
  if (outFile) {
    fs.writeFileSync(outFile, 'ECHO:' + stdin + '|SANDBOX:' + args.join(' '), 'utf8');
  }
  process.exit(0);
}

console.error('unexpected args: ' + args.join(' '));
process.exit(2);
`,
  );

  try {
    // Prompt containing backticks, $(), quotes, and redirection tokens that would
    // corrupt a shell command line and create stray files if passed via shell.
    const hostilePrompt = 'Inspect `T10` && echo $(whoami) > 0 "quoted"';

    const res = await codexRunner.run({
      cwd: repoDir,
      prompt: hostilePrompt,
      mode: 'exec',
      action: 'resume',
      threadId: 'thr-locked',
      model: 'demo-model',
      reasoningEffort: 'high',
      autoFork: true,
      env: {
        ...process.env,
        CODEX_BIN: fakeBin,
        CODEX_HOME: codexHome,
      },
    });

    assert.equal(res.ok, true);
    assert.equal(res.action, 'fork');
    assert.equal(res.forkedFrom, 'thr-locked');
    assert.equal(res.threadId, 'thr-forked-456');
    assert.match(res.lastMessage, /Inspect `T10` && echo \$\(whoami\) > 0 "quoted"/);
    assert.match(res.lastMessage, /sandbox_mode=workspace-write/);
    // Verify no stray files like "0" or "T10" were created in repoDir
    assert.deepEqual(fs.readdirSync(repoDir), []);

    // Verify invalid model slug fails fast against models_cache.json
    await assert.rejects(
      () =>
        codexRunner.run({
          cwd: repoDir,
          prompt: 'hello',
          mode: 'discuss',
          action: 'new',
          model: 'non-existent-model',
          env: {
            ...process.env,
            CODEX_BIN: fakeBin,
            CODEX_HOME: codexHome,
          },
        }),
      /not found in/i,
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('codexRunner.run: preserves existing outputFile on failure and replaces it atomically on success', async () => {
  const tmp = makeTempDir('cml-codex-output-');
  const repoDir = path.join(tmp, 'repo');
  const outFile = path.join(tmp, 'existing-output.txt');
  fs.mkdirSync(repoDir, { recursive: true });
  fs.writeFileSync(outFile, 'previous-result', 'utf8');

  const fakeBin = createFakeCodexBinary(
    tmp,
    `
import fs from 'node:fs';
const args = process.argv.slice(2);
const stdin = fs.readFileSync(0, 'utf8');
const outIdx = args.indexOf('-o');
const outPath = outIdx !== -1 ? args[outIdx + 1] : null;
if (stdin.includes('FAIL')) {
  console.error('simulated failure');
  process.exit(1);
}
console.log(JSON.stringify({ type: 'thread.started', thread_id: 'thr-ok-1' }));
if (outPath) {
  fs.writeFileSync(outPath, 'fresh-result', 'utf8');
}
process.exit(0);
`,
  );

  try {
    const failed = await codexRunner.run({
      cwd: repoDir,
      prompt: 'FAIL this run',
      mode: 'discuss',
      action: 'new',
      skipModelCheck: true,
      outputFile: outFile,
      env: { ...process.env, CODEX_BIN: fakeBin },
    });
    assert.equal(failed.ok, false);
    assert.equal(failed.outputFile, null);
    assert.equal(fs.existsSync(outFile), true);
    assert.equal(fs.readFileSync(outFile, 'utf8'), 'previous-result');

    const succeeded = await codexRunner.run({
      cwd: repoDir,
      prompt: 'SUCCEED this run',
      mode: 'discuss',
      action: 'new',
      skipModelCheck: true,
      outputFile: outFile,
      env: { ...process.env, CODEX_BIN: fakeBin },
    });
    assert.equal(succeeded.ok, true);
    assert.equal(succeeded.outputFile, outFile);
    assert.equal(succeeded.lastMessage, 'fresh-result');
    assert.equal(fs.readFileSync(outFile, 'utf8'), 'fresh-result');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
