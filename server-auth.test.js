import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { scryptSync } from 'node:crypto';

test('both accounts require a server session for dashboard data', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'dashboard-http-'));
  const port = 20000 + Math.floor(Math.random() * 30000);
  const base = `http://127.0.0.1:${port}`;
  const salt = 'integration-test-salt';
  const password = 'integration-test-password';
  const hash = scryptSync(password, salt, 64).toString('hex');
  mkdirSync(join(directory, '.dashboard-data'));
  writeFileSync(join(directory, '.dashboard-data', 'accounts.json'), JSON.stringify(
    ['emnet', 'blackyak'].map(id => ({ id, username: id, salt, hash })),
  ));
  const child = spawn(process.execPath, [resolve('server.js'), `--port=${port}`, '--host=127.0.0.1'], {
    cwd: directory,
    stdio: 'ignore',
    env: { ...process.env, GOOGLE_APPLICATION_CREDENTIALS: '' },
  });
  try {
    let ready = false;
    for (let i = 0; i < 50; i++) {
      try { await fetch(`${base}/login`); ready = true; break; }
      catch { await new Promise(resolve => setTimeout(resolve, 100)); }
    }
    assert.equal(ready, true, 'server did not start');
    const dataUrl = `${base}/api/campaign-creatives?campaign=test`;
    assert.equal((await fetch(dataUrl)).status, 401);
    assert.equal((await fetch(base + '/api/work-history')).status, 401);
    assert.equal((await fetch(base + '/api/performance-review?month=2026-11&brand=BY')).status, 401);
    const reportPath = '/api/by-daily-reports?date=2026-12-03';
    assert.equal((await fetch(base + reportPath)).status, 401);
    const bkReportPath = '/api/bk-daily-reports?date=2026-12-03';
    assert.equal((await fetch(base + bkReportPath)).status, 401);
    const post = (path, body, cookie) => fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify(body),
    });
    assert.equal((await post('/api/login', { username: 'unknown', password })).status, 401);
    for (const username of ['emnet', 'blackyak']) {
      const login = await post('/api/login', { username, password });
      assert.equal(login.status, 200);
      const cookie = login.headers.get('set-cookie')?.split(';')[0];
      assert.match(cookie, /^dashboard_session=[0-9a-f]{64}$/);
      assert.equal((await fetch(dataUrl, { headers: { Cookie: cookie } })).status, 200);
      const reportRequest = (path = reportPath, method = 'GET', body) => fetch(base + path, {
        method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const history = '/api/work-history';
      assert.deepEqual(await (await reportRequest(history)).json(), []);
      const task = { brand:'BY', date:'2026-12-28', stage:'요청', subject:'소재 변경', memo:'메모', due:'2026-12-29' };
      assert.equal((await reportRequest(history, 'POST', { ...task, date:'2026-02-30' })).status, 400);
      assert.equal((await reportRequest(history, 'POST', { ...task, brand:'invalid' })).status, 400);
      const [entry] = await (await reportRequest(history, 'POST', task)).json();
      assert.equal(entry.brand, 'BY');
      assert.equal(entry.subject, task.subject);
      const other = await post('/api/login', { username: username === 'emnet' ? 'blackyak' : 'emnet', password });
      const headers = { Cookie: other.headers.get('set-cookie').split(';')[0], 'Content-Type': 'application/json' };
      const shared = await (await fetch(base + history, { headers })).json();
      assert.deepEqual(shared, [entry]);
      const [done] = await (await fetch(base + history, { headers, method: 'PUT',
        body: JSON.stringify({ ...entry, brand:'BK', stage:'완료', memo:'상대 계정 수정' }) })).json();
      assert.deepEqual(await (await reportRequest(history)).json(), [done]);
      assert.equal(done.brand, 'BK');
      assert.equal(done.memo, '상대 계정 수정');
      assert.equal(done.stage, '완료');
      assert.equal((await reportRequest(history, 'DELETE', entry)).status, 409);
      const [reopened] = await (await reportRequest(history,'PUT',{...done, stage:'요청'})).json();
      assert.equal(reopened.stage, '요청');
      assert.deepEqual(await (await reportRequest(history, 'DELETE', reopened)).json(), []);
      const permission = await (await reportRequest('/api/account')).json();
      assert.equal(permission.canImportHistory, username === 'emnet');
      const upload = () => reportRequest(history + '/import', 'POST', {records:[task, task]});
      if (username === 'blackyak') assert.equal((await upload()).status,403);
      else {
        const imported = await (await upload()).json();
        assert.equal(imported.added,1);
        assert.equal((await (await upload()).json()).added,0);
        assert.deepEqual(await (await fetch(base + history, { headers })).json(), imported.items);
        await reportRequest(history, 'DELETE', imported.items[0]);
      }
      assert.deepEqual(await (await fetch(base + history, { headers })).json(), []);
      const mktSales = reportPath + '&business=MKT&campaign=Sales';
      const perfSales = reportPath + '&business=PERF&campaign=Sales';
      const perfOther = reportPath + '&business=PERF&campaign=Other';
      const bkPerfSales = bkReportPath + '&business=PERF&campaign=Sales';
      if (username === 'emnet') {
        assert.equal((await reportRequest('/api/by-daily-reports?date=2026-02-30')).status, 400);
        assert.equal((await reportRequest(reportPath, 'PUT', { content: '운영 메모' })).status, 200);
        const post = { title: '캠페인 A', content: '광고비와 매출\n운영 변경사항' };
        for (let i = 0; i < 4; i++) assert.equal((await reportRequest(reportPath, 'POST', post)).status, 201);
        assert.equal((await reportRequest(reportPath, 'POST', post)).status, 409);
        assert.equal((await reportRequest(mktSales, 'PUT', { content: 'Sales 운영 메모' })).status, 200);
        assert.equal((await reportRequest(mktSales, 'POST', post)).status, 201);
        assert.equal((await reportRequest(perfSales, 'POST', { ...post, title: 'PERF 전용' })).status, 201);
        const emptyBk = await (await reportRequest(bkPerfSales)).json();
        assert.deepEqual(emptyBk.posts, []);
        assert.equal(emptyBk.notes, '');
        assert.equal((await reportRequest(bkPerfSales, 'PUT', { content: 'BK 운영 메모' })).status, 200);
        assert.equal((await reportRequest(bkPerfSales, 'POST', { ...post, title: 'BK 전용' })).status, 201);
      } else {
        const report = await (await reportRequest()).json();
        assert.equal(report.notes, '운영 메모');
        assert.equal(report.posts.length, 4);
        const postPath = reportPath + '&id=' + report.posts[0].id;
        const updated = await (await reportRequest(postPath, 'PUT', { title: '수정한 글', content: '<b>본문</b>' })).json();
        assert.equal(updated.posts[0].content, '<b>본문</b>');
        const deleted = await (await reportRequest(postPath, 'DELETE')).json();
        assert.equal(deleted.posts.length, 3);
        const otherDate = await (await reportRequest('/api/by-daily-reports?date=2026-12-04')).json();
        assert.deepEqual(otherDate, { notes: '', posts: [], scope: { business: 'all', campaign: 'all' }, limit: 4 });
        const mkt = await (await reportRequest(mktSales)).json();
        const perf = await (await reportRequest(perfSales)).json();
        const other = await (await reportRequest(perfOther)).json();
        assert.deepEqual(mkt.scope, { business: 'MKT', campaign: 'Sales' });
        assert.deepEqual(mkt.posts.map(post => post.title), ['캠페인 A']);
        assert.deepEqual(perf.posts.map(post => post.title), ['PERF 전용']);
        assert.equal(mkt.notes, 'Sales 운영 메모');
        assert.equal(perf.notes, mkt.notes);
        assert.equal(other.notes, '');
        assert.deepEqual(other.posts, []);
        assert.equal((await reportRequest(perfSales + '&id=' + mkt.posts[0].id, 'DELETE')).status, 404);
        const bk = await (await reportRequest(bkPerfSales)).json();
        assert.equal(bk.notes, 'BK 운영 메모');
        assert.deepEqual(bk.posts.map(post => post.title), ['BK 전용']);
        const bkPostPath = bkPerfSales + '&id=' + bk.posts[0].id;
        assert.equal((await reportRequest(bkPostPath, 'PUT', { title: 'BK 수정', content: '수정한 내용' })).status, 200);
        const movedBk = bkPerfSales.replace('2026-12-03', '2026-12-04');
        const edit = { title: 'BK 날짜 수정', content: '변경된 날짜의 게시글' };
        assert.equal((await reportRequest(bkPostPath, 'PUT', { ...edit, newDate: '2026-02-30' })).status, 400);
        for (let i = 0; i < 4; i++) {
          assert.equal((await reportRequest(movedBk, 'POST', edit)).status, 201);
        }
        assert.equal((await reportRequest(bkPostPath, 'PUT', { ...edit, newDate: '2026-12-04' })).status, 409);
        assert.equal((await (await reportRequest(bkPerfSales)).json()).posts[0].title, 'BK 수정');
        const destination = movedBk.replace('2026-12-04', '2026-12-05');
        assert.equal((await reportRequest(destination, 'PUT', { content: '새 날짜 운영 메모' })).status, 200);
        const moved = await reportRequest(bkPostPath, 'PUT', { ...edit, newDate: '2026-12-05' });
        assert.equal(moved.status, 200);
        const source = await moved.json();
        assert.deepEqual(source.posts, []);
        assert.equal(source.notes, 'BK 운영 메모');
        const destinationReport = await (await reportRequest(destination)).json();
        assert.deepEqual(destinationReport.posts, [{ id: bk.posts[0].id, ...edit }]);
        assert.equal(destinationReport.notes, '새 날짜 운영 메모');
        const listPath = bkPerfSales + '&page=';
        for (let day = 6; day <= 22; day++) {
          const path = bkPerfSales.replace('2026-12-03', `2026-12-${String(day).padStart(2, '0')}`);
          assert.equal((await reportRequest(path, 'POST', { ...edit, title: `게시글 ${day}` })).status, 201);
        }
        const latest = await (await reportRequest(listPath + '1')).json();
        assert.deepEqual(latest.pagination, { page: 1, pageCount: 6, total: 22 });
        assert.deepEqual(latest.posts.map(post => post.date), ['2026-12-22', '2026-12-21', '2026-12-20', '2026-12-19']);
        assert.equal(latest.notes, 'BK 운영 메모');
        const oldest = await (await reportRequest(listPath + '7')).json();
        assert.deepEqual(oldest.pagination, { page: 6, pageCount: 6, total: 22 });
        assert.deepEqual(oldest.posts.map(post => post.date), ['2026-12-04', '2026-12-04']);
        assert.equal((await reportRequest(listPath + '0')).status, 400);
        const byList = await (await reportRequest(perfSales + '&page=1')).json();
        assert.deepEqual(byList.posts.map(post => post.title), ['PERF 전용']);
        const legacyList = await (await reportRequest(reportPath + '&page=1')).json();
        assert.deepEqual(legacyList.posts.map(post => post.date), Array(3).fill('2026-12-03'));
        assert.equal((await reportRequest(destination + '&id=' + bk.posts[0].id, 'DELETE')).status, 200);
        assert.deepEqual((await (await reportRequest(perfSales)).json()).posts, perf.posts);
      }
      assert.equal((await post('/api/credentials', {}, cookie)).status, 405);
      assert.equal((await post('/api/logout', {}, cookie)).status, 200);
      assert.equal((await fetch(dataUrl, { headers: { Cookie: cookie } })).status, 401);
    }
  } finally {
    if (child.exitCode === null) {
      const exited = new Promise(resolve => child.once('exit', resolve));
      child.kill();
      await exited;
    }
    rmSync(directory, { recursive: true, force: true });
  }
});
