import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

test('preview checks local dependencies, both manifests and failed installs before startup', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'dashboard-preview-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const file of ['package.json', 'package-lock.json', 'prepare-preview.mjs']) {
    copyFileSync(resolve(file), join(cwd, file));
  }
  // Use the installed package as a fixture so the test never contacts the registry.
  const npm = join(cwd, 'npm.mjs');
  writeFileSync(npm, `
    import { cpSync, appendFileSync } from 'node:fs';
    if (process.argv[2] !== 'ci') process.exit(2);
    appendFileSync('calls', '1');
    cpSync(process.env.FIXTURE, 'node_modules/fflate', { recursive: true });
  `);
  function check(count) {
    const run = spawnSync(process.execPath, ['prepare-preview.mjs'], {
      cwd, encoding: 'utf8', env: { ...process.env, npm_execpath: npm, FIXTURE: resolve('node_modules/fflate') },
    });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(readFileSync(join(cwd, 'calls'), 'utf8').length, count);
  }
  check(1);
  check(1);
  rmSync(join(cwd, 'node_modules/fflate/esm/browser.js'));
  check(2);
  appendFileSync(join(cwd, 'package-lock.json'), ' ');
  check(3);
  appendFileSync(join(cwd, 'package.json'), ' ');
  check(4);
  writeFileSync(npm, 'process.exit(1)');
  rmSync(join(cwd, 'node_modules/fflate/package.json'));
  const failure = spawnSync(process.execPath, ['prepare-preview.mjs'], {
    cwd, encoding: 'utf8', env: { ...process.env, npm_execpath: npm },
  });
  assert.equal(failure.status, 1);
  assert.match(failure.stderr, /npm ci 실패/);
});
