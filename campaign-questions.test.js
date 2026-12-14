import assert from 'node:assert/strict';
import test from 'node:test';
import { isCampaignRevenueComparison, parseCampaignQuestion, parseMediaQuestion } from './campaign-questions.js';
import { resolveMediaQuestion } from './campaign-question-gpt.js';
import { compareCampaignRevenue, reportMediaCatalog, reportMediaSnapshot } from './campaign-workbook.js';

const context = { campaigns: ['Sales', 'Hima WSP'], latestDate: '2026-12-10' };

test('블랙야크 단일 기간 질문이 한국시간 날짜와 요청 지표를 구분한다', () => {
  assert.deepEqual(parseMediaQuestion('어제 네이버 SA 광고비 얼마야?', '2026-12-13'), {
    media: '네이버 SA', basis: 'media', start: '2026-12-13', end: '2026-12-13', metrics: ['cost'],
  });
  const result = parseMediaQuestion('2026-12-01 ~ 2026-12-13 네이버 SA 클릭, GA 구매, 매출, ROAS 알려줘', '2026-12-13');
  assert.deepEqual(result, {
    media: '네이버 SA', basis: 'ga', start: '2026-12-01', end: '2026-12-13', metrics: ['clicks', 'purchases', 'revenue', 'roas'],
  });
  assert.equal(parseMediaQuestion('최근 7일 전체 매체 광고비', '2026-12-13').start, '2026-12-07');
  assert.match(parseMediaQuestion('오늘 네이버 SA 광고비', '2026-12-13').clarification, /2026-12-13/);
  assert.equal(parseMediaQuestion('어제 틱톡 광고비 얼마야?', '2026-12-13'), null);
  assert.equal(isCampaignRevenueComparison('Sales 11/1~15, 11/16~30 매체·GA 매출이 감소한 매체는?'), true);
});

test('매체 조회는 시트의 매체 그룹과 구매 열을 사용하며 ROAS는 합계로 계산한다', () => {
  const date = '2026-12-13';
  const row = (tab, cost, clicks, purchases, revenue, gaPurchases, gaRevenue) => ({
    campaignName: 'Sales', date, tab, cost, clicks, purchases, revenue, gaPurchases, gaRevenue,
  });
  const sources = {
    BY: [row('네이버SA', 100, 10, 2, 200, 1, 150), row('네이버GFA', 1000, 99, 90, 9000)],
    BK: [row('네이버BSA', 300, 20, 0, 0, null, 50), { ...row('네이버SA', 900, 99, 90, 9000), date: '2026-12-12' }],
    skippedTabs: ['메타_BY', '네이버 쇼핑검색_BK'],
  };
  const scope = { media: '네이버 SA', basis: 'media', start: date, end: date, metrics: ['cost', 'clicks', 'purchases', 'revenue', 'roas'] };
  const snapshot = reportMediaSnapshot(sources, scope);
  assert.deepEqual(snapshot.results.map(item => item.value), [400, 30, 2, 200, 50]);
  assert.deepEqual(snapshot.skippedTabs, ['네이버 쇼핑검색_BK']);
  assert.deepEqual(reportMediaSnapshot(sources, { ...scope, basis: 'ga' }).results.map(item => item.value), [400, 30, 1, 200, 50]);
  const empty = reportMediaSnapshot(sources, { ...scope, media: '크리테오' });
  assert.equal(empty.empty, true);
  assert(empty.results.every(item => item.value === null));
});

test('시트에 추가된 매체와 전체 매체별 표를 같은 원본에서 조회한다', () => {
  const date = '2026-12-13';
  const row = (tab, cost, revenue) => ({ date, tab, campaignName: 'Sales', cost, revenue });
  const records = {
    mediaTabs: ['모비온', '토스', '네이버SA', '네이버BSA'],
    BY: [row('모비온', 100, 500), row('네이버SA', 200, 600)],
    BK: [row('토스', 300, 300), row('네이버BSA', 400, 0)],
  };
  const mediaNames = reportMediaCatalog(records);
  const ask = question => reportMediaSnapshot(records, parseMediaQuestion(question, date, mediaNames));
  assert.equal(ask('어제 모비온 매출 얼마야?').results[0].value, 500);
  assert.equal(ask('어제 네이버BSA 광고비').results[0].value, 400);
  assert.equal(ask('어제 네이버 SA 광고비').results[0].value, 600);
  assert.equal(ask('어제 모든 매체 광고비 합계').results[0].value, 1000);
  const breakdown = ask('어제 매체별 광고비, 매출, ROAS 알려줘');
  assert.deepEqual(breakdown.results.map(result => result.value), [1000, 1400, 140]);
  assert.deepEqual(breakdown.mediaRows.map(row => [row.media, ...row.results.map(item => item.value)]), [
    ['네이버 SA', 600, 600, 100], ['모비온', 100, 500, 500], ['토스', 300, 300, 100],
  ]);
});

test('Responses API의 구조화 조회 조건만 사용하고 키가 없으면 요청하지 않는다', async () => {
  const question = '어제 검색광고에 쓴 돈 알려줄래?';
  const fetcher = async (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    const request = JSON.parse(options.body);
    assert.equal(request.store, false);
    assert.equal(request.input, question);
    assert.equal(request.text.format.strict, true);
    assert(request.text.format.schema.properties.media.enum.includes('모비온'));
    return Response.json({ status: 'completed', output: [{ content: [{ type: 'output_text', text: JSON.stringify({
      kind: 'lookup', media: '네이버 SA', basis: 'media', start: '2026-12-13', end: '2026-12-13', metrics: ['cost'], breakdown: false,
    }) }] }] });
  };
  assert.equal(await resolveMediaQuestion(question, '2026-12-13', { fetcher: () => assert.fail('API called without a key') }), null);
  assert.deepEqual(await resolveMediaQuestion(question, '2026-12-13', { apiKey: 'test', fetcher, mediaNames: ['네이버 SA', '모비온'] }), {
    media: '네이버 SA', basis: 'media', start: '2026-12-13', end: '2026-12-13', metrics: ['cost'],
  });
});

test('블랙야크 봇이 축약된 두 기간과 매체·GA 매출 감소 질문을 읽는다', () => {
  const parsed = parseCampaignQuestion('SALES 11/1~~15 ,11/16~~30 기간 매체, GA 매출이 감소한 매체가 뭐야?', context);
  assert.deepEqual(parsed, {
    campaign: 'Sales',
    previous: { start: '2026-11-01', end: '2026-11-15' },
    current: { start: '2026-11-16', end: '2026-11-30' },
    metrics: ['revenue', 'gaRevenue'],
    direction: 'decrease',
  });
  const gaOnly = parseCampaignQuestion('히마 WSP의 2026년 11월 1일~15일 대비 11월 16일~30일 GA 매출 증가 매체', context);
  assert.equal(gaOnly.campaign, 'Hima WSP');
  assert.deepEqual(gaOnly.metrics, ['gaRevenue']);
  assert.equal(gaOnly.direction, 'increase');
});

test('두 기간 중 잘못된 날짜와 아직 집계되지 않은 날짜를 확인한다', () => {
  assert.match(parseCampaignQuestion('Sales 11/1~31, 12/1~10 매체 매출 비교', context).clarification, /날짜/);
  assert.match(parseCampaignQuestion('Sales 11/1~15, 12/1~15 GA 매출 감소', context).clarification, /2026-12-10/);
  assert.match(parseCampaignQuestion('Sales 11/1~15 GA 매출', context).clarification, /두 기간/);
});

test('매체와 GA 매출 감소를 각각 합산하고 없는 값과 수집된 0을 구분한다', () => {
  const query = parseCampaignQuestion('Sales 11/1~15, 11/16~30 매출 감소', context);
  const row = (date, tab, revenue, gaRevenue, campaign = 'Sales') => ({ date, tab, revenue, gaRevenue, campaign });
  const report = { records: [
    row('2026-11-02', '메타', 30, 60), row('2026-11-15', '메타', 70, null),
    row('2026-11-26', '메타', 0, 100), row('2026-11-26', '메타', 1000, 1000, 'Hima WSP'),
    row('2026-11-04', '유튜브', 10, 90), row('2026-11-26', '유튜브', null, 45),
  ] };
  assert.deepEqual(compareCampaignRevenue(report, query), [
    { metric: 'revenue', rows: [{ media: '메타', previous: 100, current: 0, change: -100, percent: -100 }], missing: 1 },
    { metric: 'gaRevenue', rows: [{ media: '유튜브', previous: 90, current: 45, change: -45, percent: -50 }], missing: 0 },
  ]);
});
