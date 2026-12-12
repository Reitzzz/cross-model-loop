import { codexRunner } from '../runners/codex.mjs';
import { deepseekHarnessRunner } from '../runners/deepseek-harness.mjs';
import { grokBuildRunner } from '../runners/grok-build.mjs';

const RUNNERS = new Map([
  [codexRunner.id, codexRunner],
  [deepseekHarnessRunner.id, deepseekHarnessRunner],
  [grokBuildRunner.id, grokBuildRunner],
]);

export function listRunners() {
  return Array.from(RUNNERS.values()).map((runner) => ({
    id: runner.id,
    displayName: runner.displayName,
    status: runner.status,
    envVar: runner.envVar,
  }));
}

export function getRunner(id = 'codex') {
  const runner = RUNNERS.get(id);
  if (!runner) {
    const names = Array.from(RUNNERS.keys()).join(', ');
    throw new Error(`Unknown runner "${id}". Available runners: ${names}`);
  }
  return runner;
}
