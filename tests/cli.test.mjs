import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnCollect } from '../scripts/lib/exec-utils.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CML_PATH = path.resolve(__dirname, '../scripts/cml.mjs');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createFakeCodexBinary(dir) {
  const jsPath = path.join(dir, 'stub-codex.mjs');
  const script = `
import fs from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === '--version') {
  console.log('codex-cli 0.0.0-test');
  process.exit(0);
}
const stdin = fs.readFileSync(0, 'utf8');
const outIdx = args.indexOf('-o');
const outFile = outIdx !== -1 ? args[outIdx + 1] : null;
const isResume = args[1] === 'resume';
const modelIdx = args.indexOf('-m');
const model = modelIdx !== -1 ? args[modelIdx + 1] : 'default';
if (model === 'failing-model') {
  console.error('simulated model failure');
  process.exit(1);
}
const threadId = isResume ? args[args.length - 2] : 'thr-' + model + '-1';
console.log(JSON.stringify({ type: 'thread.started', thread_id: threadId }));
if (outFile) {
  fs.writeFileSync(outFile, JSON.stringify({ action: isResume ? 'resume' : 'new', model, prompt: stdin }), 'utf8');
}
process.exit(0);
`;
  fs.writeFileSync(jsPath, script, 'utf8');
  if (process.platform === 'win32') {
    const cmdPath = path.join(dir, 'stub-codex.cmd');
    fs.writeFileSync(
      cmdPath,
      `@echo off\r\n"${process.execPath}" "${jsPath}" %*\r\n`,
      'utf8',
    );
    return cmdPath;
  }
  const shPath = path.join(dir, 'stub-codex.sh');
  fs.writeFileSync(
    shPath,
    `#!/bin/sh\nexec "${process.execPath}" "${jsPath}" "$@"\n`,
    'utf8',
  );
  fs.chmodSync(shPath, 0o755);
  return shPath;
}

test('cml CLI: runners, doctor, state, and model-switch cache protection end-to-end', async () => {
  const tmp = makeTempDir('cml-cli-e2e-');
  const repoDir = path.join(tmp, 'sample-repo');
  const stateDir = path.join(tmp, 'state');
  const codexHome = path.join(tmp, 'codex-home');
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(codexHome, { recursive: true });

  const fakeBin = createFakeCodexBinary(tmp);
  const env = {
    ...process.env,
    CODEX_BIN: fakeBin,
    CODEX_HOME: codexHome,
    CML_STATE_DIR: stateDir,
  };

  try {
    // 1. runners lists codex (ready) + deepseek-harness & grok-build (planned)
    const runnersRes = await spawnCollect(process.execPath, [CML_PATH, 'runners', '--json'], { env });
    assert.equal(runnersRes.exitCode, 0);
    const runnersPayload = JSON.parse(runnersRes.stdout);
    const ids = runnersPayload.runners.map((r) => `${r.id}:${r.status}`);
    assert.ok(ids.includes('codex:ready'));
    assert.ok(ids.includes('deepseek-harness:planned'));
    assert.ok(ids.includes('grok-build:planned'));

    // 2. doctor succeeds against stub binary
    const docRes = await spawnCollect(process.execPath, [CML_PATH, 'doctor', '--runner', 'codex', '--json'], { env });
    assert.equal(docRes.exitCode, 0);
    const docPayload = JSON.parse(docRes.stdout);
    assert.equal(docPayload.ok, true);
    assert.equal(docPayload.version, 'codex-cli 0.0.0-test');

    // 3. First discuss run with model-a creates new thread & writes state
    const turn1 = await spawnCollect(
      process.execPath,
      [
        CML_PATH,
        'run',
        '--cwd',
        repoDir,
        '--runner',
        'codex',
        '--mode',
        'discuss',
        '--model',
        'model-a',
        '--batch',
        'Batch 1',
        '--skip-model-check',
        '--json',
      ],
      { env, stdinText: 'Align Batch 1 scope' },
    );
    assert.equal(turn1.exitCode, 0, turn1.stderr);
    const t1 = JSON.parse(turn1.stdout);
    assert.equal(t1.action, 'new');
    assert.equal(t1.threadId, 'thr-model-a-1');

    // 4. Second exec run with SAME model-a automatically resumes thr-model-a-1
    const turn2 = await spawnCollect(
      process.execPath,
      [
        CML_PATH,
        'run',
        '--cwd',
        repoDir,
        '--runner',
        'codex',
        '--mode',
        'exec',
        '--model',
        'model-a',
        '--skip-model-check',
        '--json',
      ],
      { env, stdinText: 'Implement Batch 1' },
    );
    assert.equal(turn2.exitCode, 0, turn2.stderr);
    const t2 = JSON.parse(turn2.stdout);
    assert.equal(t2.action, 'resume');
    assert.equal(t2.threadId, 'thr-model-a-1');

    // 5. Third run switching to model-b automatically opens a fresh thread
    const turn3 = await spawnCollect(
      process.execPath,
      [
        CML_PATH,
        'run',
        '--cwd',
        repoDir,
        '--runner',
        'codex',
        '--mode',
        'discuss',
        '--model',
        'model-b',
        '--skip-model-check',
        '--json',
      ],
      { env, stdinText: 'Start Batch 2 on model-b' },
    );
    assert.equal(turn3.exitCode, 0, turn3.stderr);
    const t3 = JSON.parse(turn3.stdout);
    assert.equal(t3.action, 'new');
    assert.equal(t3.threadId, 'thr-model-b-1');
    assert.match(t3.planReason, /model changed/i);

    // 6. Failed model switch does NOT pollute existing handoff state
    const failedSwitch = await spawnCollect(
      process.execPath,
      [
        CML_PATH,
        'run',
        '--cwd',
        repoDir,
        '--runner',
        'codex',
        '--mode',
        'discuss',
        '--model',
        'failing-model',
        '--batch',
        'Batch Broken',
        '--skip-model-check',
        '--json',
      ],
      { env, stdinText: 'Try switching to a broken model' },
    );
    assert.notEqual(failedSwitch.exitCode, 0);
    const failedPayload = JSON.parse(failedSwitch.stdout);
    assert.equal(failedPayload.ok, false);

    // 7. State still reflects latest successful model, thread, and batch
    const stRes = await spawnCollect(
      process.execPath,
      [CML_PATH, 'state', 'show', '--cwd', repoDir, '--json'],
      { env },
    );
    assert.equal(stRes.exitCode, 0);
    const st = JSON.parse(stRes.stdout);
    assert.equal(st.exists, true);
    assert.equal(st.state.model, 'model-b');
    assert.equal(st.state.threadId, 'thr-model-b-1');
    assert.equal(st.state.batch, 'Batch 1');

    // 8. Planned runner (deepseek-harness / grok-build) fails with actionable message
    const plannedRes = await spawnCollect(
      process.execPath,
      [
        CML_PATH,
        'run',
        '--cwd',
        repoDir,
        '--runner',
        'deepseek-harness',
        '--mode',
        'discuss',
        '--prompt',
        'hello',
      ],
      { env },
    );
    assert.notEqual(plannedRes.exitCode, 0);
    assert.match(plannedRes.stderr, /planned adapter stub/i);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
