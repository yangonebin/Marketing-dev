import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('.', import.meta.url));
const read = name => readFileSync(resolve(root, name), 'utf8');
const marker = 'node_modules/.preview-dependencies';

function ready(packages) {
  try {
    for (const name of Object.keys(packages[''].dependencies ?? {})) {
      const path = 'node_modules/' + name;
      if (JSON.parse(read(path + '/package.json')).version !== packages[path]?.version) return false;
    }
    // Probe both entry points in a fresh process so a failed import cannot be cached.
    return spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { unzipSync, strFromU8 } from 'fflate';
      import { zipSync, strToU8 } from './node_modules/fflate/esm/browser.js';
      if (strFromU8(unzipSync(zipSync({check: strToU8('ok')})).check) !== 'ok') process.exit(1);
    `], { cwd: root }).status === 0;
  } catch {
    return false;
  }
}

function prepare() {
  const manifest = read('package.json');
  const lock = read('package-lock.json');
  const { packages } = JSON.parse(lock);
  const version = JSON.parse(manifest).dependencies?.fflate;
  if (!version || packages[''].dependencies?.fflate !== version || !packages['node_modules/fflate']?.version) {
    throw Error('fflate 운영 의존성과 package-lock.json을 확인하세요.');
  }
  const key = createHash('sha256').update(manifest).update(lock).digest('hex');
  let previous;
  try { previous = read(marker); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (key === previous && ready(packages)) return;

  console.log('미리보기 의존성 설치 중 (npm ci)', root);
  const result = spawnSync(process.execPath, [process.env.npm_execpath, 'ci', '--no-audit', '--no-fund'],
    { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error('npm ci 실패. 위 npm 오류와 잠금 파일, 네트워크 연결을 확인하세요.');
  if (!ready(packages)) throw Error('설치 후 패키지 버전 또는 fflate 압축 테스트 실패');
  writeFileSync(resolve(root, marker), key);
}

try {
  prepare();
} catch (error) {
  console.error('미리보기 실행 중단:', error.message);
  process.exitCode = 1;
}
