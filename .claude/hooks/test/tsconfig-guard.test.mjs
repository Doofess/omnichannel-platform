// typescript-native-lsp keeps TypeScript's content mappers on, and a project setting can't turn them off
// (.claude/skills/typescript-native-lsp/VENDOR.md). From TypeScript 7.1 a `contentMappers` entry in a tsconfig makes
// the language server run the command it names in every Claude Code session, so none may be committed unreviewed.
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cleanup, makeRepo } from './_helpers.mjs';
import { findContentMappers } from './tsconfig-guard.mjs';

after(cleanup);

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

describe('tsconfig contentMappers guard', () => {
  it('finds a tracked tsconfig that declares contentMappers', () => {
    const repo = makeRepo({
      'tsconfig.json': '{ "compilerOptions": {} }\n',
      'packages/x/tsconfig.build.json': '{ "contentMappers": [{ "command": "node x.js" }] }\n',
    });
    assert.deepEqual(findContentMappers(repo), ['packages/x/tsconfig.build.json']);
  });

  it('this repository has none', () => {
    assert.deepEqual(findContentMappers(REPO), []);
  });
});
