import fs from 'node:fs';
import path from 'node:path';
import { findOnPath } from '../lib/exec-utils.mjs';

async function resolveBinary(env = process.env) {
  if (env.GROK_BUILD_BIN) {
    const explicit = path.resolve(env.GROK_BUILD_BIN);
    return fs.existsSync(explicit)
      ? { path: explicit, source: 'GROK_BUILD_BIN' }
      : null;
  }
  const onPath =
    (await findOnPath('grok-build', env)) ||
    (await findOnPath('grok', env));
  return onPath ? { path: onPath, source: 'PATH' } : null;
}

export const grokBuildRunner = {
  id: 'grok-build',
  displayName: 'Grok Build',
  status: 'planned',
  envVar: 'GROK_BUILD_BIN',

  async doctor({ env = process.env } = {}) {
    const resolved = await resolveBinary(env);
    return {
      ok: false,
      runner: 'grok-build',
      status: 'planned',
      binary: resolved?.path || null,
      source: resolved?.source || null,
      message:
        'Adapter stub ready for implementation. See references/runners.md to wire Grok Build non-interactive CLI flags.',
    };
  },

  async listModels() {
    return {
      ok: false,
      runner: 'grok-build',
      status: 'planned',
      models: [],
      message:
        'Grok Build adapter is not yet wired. Implement listModels() in scripts/runners/grok-build.mjs.',
    };
  },

  async run() {
    throw new Error(
      'Runner "grok-build" is a planned adapter stub. Implement run() in scripts/runners/grok-build.mjs following references/runners.md.',
    );
  },
};
