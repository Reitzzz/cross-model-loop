import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  clearState,
  getStatePath,
  readState,
  resolveSessionPlan,
  writeState,
} from '../scripts/lib/state.mjs';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('state: read/write/clear isolates per-repo state in OS temp dir', () => {
  const stateDir = makeTempDir('cml-state-test-');
  const repoA = path.join(stateDir, 'repo-alpha');
  const repoB = path.join(stateDir, 'repo-beta');

  try {
    assert.notEqual(
      getStatePath(repoA, stateDir),
      getStatePath(repoB, stateDir),
    );

    const initial = readState(repoA, { stateDir });
    assert.equal(initial.exists, false);
    assert.equal(initial.state.threadId, null);

    const saved = writeState(
      repoA,
      {
        runner: 'codex',
        model: 'model-a',
        reasoningEffort: 'high',
        threadId: 'thread-001',
        batch: 'Batch 1',
        queue: ['Batch 2', 'Batch 3'],
        status: 'implementing',
        reworkRound: 1,
      },
      { stateDir },
    );

    assert.equal(fs.existsSync(saved.statePath), true);
    const reloaded = readState(repoA, { stateDir });
    assert.equal(reloaded.exists, true);
    assert.equal(reloaded.state.model, 'model-a');
    assert.equal(reloaded.state.threadId, 'thread-001');
    assert.deepEqual(reloaded.state.queue, ['Batch 2', 'Batch 3']);
    assert.equal(reloaded.state.reworkRound, 1);

    const other = readState(repoB, { stateDir });
    assert.equal(other.exists, false);

    const cleared = clearState(repoA, { stateDir });
    assert.equal(cleared.cleared, true);
    assert.equal(readState(repoA, { stateDir }).exists, false);
  } finally {
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

test('resolveSessionPlan: reuses thread for same runner+model, starts fresh on model or runner switch', () => {
  const savedState = {
    runner: 'codex',
    model: 'model-v1',
    threadId: 'thr-111',
  };

  // Same runner + same model -> resume for prefix cache
  const same = resolveSessionPlan({
    requestedSession: 'auto',
    runner: 'codex',
    model: 'model-v1',
    state: savedState,
  });
  assert.equal(same.action, 'resume');
  assert.equal(same.threadId, 'thr-111');

  // Model switch -> fresh session automatically to avoid cache pollution
  const switchedModel = resolveSessionPlan({
    requestedSession: 'auto',
    runner: 'codex',
    model: 'model-v2',
    state: savedState,
  });
  assert.equal(switchedModel.action, 'new');
  assert.equal(switchedModel.threadId, null);
  assert.match(switchedModel.reason, /model changed/i);

  // Runner switch -> fresh session automatically
  const switchedRunner = resolveSessionPlan({
    requestedSession: 'auto',
    runner: 'deepseek-harness',
    model: 'model-v1',
    state: savedState,
  });
  assert.equal(switchedRunner.action, 'new');
  assert.equal(switchedRunner.threadId, null);

  // Explicit resume across models fails fast unless overridden
  assert.throws(
    () =>
      resolveSessionPlan({
        requestedSession: 'resume',
        runner: 'codex',
        model: 'model-v2',
        state: savedState,
      }),
    /protect prompt cache/i,
  );

  // Explicit override allowed
  const forced = resolveSessionPlan({
    requestedSession: 'resume',
    runner: 'codex',
    model: 'model-v2',
    state: savedState,
    allowModelSwitchResume: true,
  });
  assert.equal(forced.action, 'resume');
  assert.equal(forced.threadId, 'thr-111');

  // Explicit fork uses saved thread
  const forked = resolveSessionPlan({
    requestedSession: 'fork',
    runner: 'codex',
    model: 'model-v1',
    state: savedState,
  });
  assert.equal(forked.action, 'fork');
  assert.equal(forked.threadId, 'thr-111');
});
