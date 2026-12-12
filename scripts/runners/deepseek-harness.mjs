import fs from 'node:fs';
import path from 'node:path';
import { findOnPath } from '../lib/exec-utils.mjs';

async function resolveBinary(env = process.env) {
  if (env.DEEPSEEK_HARNESS_BIN) {
    const explicit = path.resolve(env.DEEPSEEK_HARNESS_BIN);
    return fs.existsSync(explicit)
      ? { path: explicit, source: 'DEEPSEEK_HARNESS_BIN' }
      : null;
  }
  const onPath =
    (await findOnPath('deepseek-harness', env)) ||
    (await findOnPath('dsh', env));
  return onPath ? { path: onPath, source: 'PATH' } : null;
}

export const deepseekHarnessRunner = {
  id: 'deepseek-harness',
  displayName: 'DeepSeek Harness',
  status: 'planned',
  envVar: 'DEEPSEEK_HARNESS_BIN',

  async doctor({ env = process.env } = {}) {
    const resolved = await resolveBinary(env);
    return {
      ok: false,
      runner: 'deepseek-harness',
      status: 'planned',
      binary: resolved?.path || null,
      source: resolved?.source || null,
      message:
        'Adapter stub ready for implementation. See references/runners.md to wire DeepSeek Harness non-interactive CLI flags.',
    };
  },

  async listModels() {
    return {
      ok: false,
      runner: 'deepseek-harness',
      status: 'planned',
      models: [],
      message:
        'DeepSeek Harness adapter is not yet wired. Implement listModels() in scripts/runners/deepseek-harness.mjs.',
    };
  },

  async run() {
    throw new Error(
      'Runner "deepseek-harness" is a planned adapter stub. Implement run() in scripts/runners/deepseek-harness.mjs following references/runners.md.',
    );
  },
};
