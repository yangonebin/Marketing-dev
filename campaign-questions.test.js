import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCampaignQuestion } from './campaign-questions.js';
import { compareCampaignRevenue } from './campaign-workbook.js';

const context = { campaigns: ['Sales', 'Hima WSP'], latestDate: '2026-12-10' };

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
