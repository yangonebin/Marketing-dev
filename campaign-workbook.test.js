import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyReportSources, reportCampaignCreatives, reportForBrand, reportMediaProducts, reportMediaTable, reportOptions, reportOverview, reportSummary } from './campaign-workbook.js';

const row = (date, tab, campaignName, metrics) => ({
  date, tab, campaignName, campaign: 'WinterKids', business: 'MKT', kpi: '전환', mediaAdType: 'NV - SA', ...metrics,
});
const periods = { business: 'all', startDate: '2026-12-07', endDate: '2026-12-10' };
const by = row('2026-12-07', '네이버SA', 'MKT_WINTERKIDS', {
  cost: 100, impressions: 80, clicks: 10, purchases: 3, revenue: 500, sessions: 20, gaPurchases: 1, gaRevenue: 25,
});
const bk = row('2026-12-07', '네이버GFA', 'PERF_WINTERKIDS', { cost: 200, impressions: 120, clicks: 30 });

test('캠페인 선택 목록은 미디어믹스 시작일과 같은 범위의 첫 실적일을 제공한다', () => {
  const plan = { campaign: by.campaign, business: by.business, kpi: by.kpi, mediaAdType: by.mediaAdType, operationStart: '12월 1일' };
  const key = JSON.stringify([plan.campaign, plan.business, plan.kpi, plan.mediaAdType]);
  const options = reportOptions({ plans: new Map([[key, plan]]), records: [
    by, { ...by, date: '2026-12-03' }, { ...by, business: 'PERF', date: '2026-11-26' },
  ] });
  assert.deepEqual(options.filterRows, [
    { ...plan, firstRecordedDate: '2026-12-03' },
    { campaign: by.campaign, business: 'PERF', kpi: by.kpi, mediaAdType: by.mediaAdType, firstRecordedDate: '2026-11-26' },
  ]);
});

test('성과 개요와 매체별 리포트가 두 탭 묶음을 합산하고 네이버 SA와 GFA를 분리한다', () => {
  const sources = { BY: [by, { ...by, date: '2026-12-06' }], BK: [bk] };
  const overview = reportOverview(sources, periods);
  assert.equal(overview.metrics.cost, 300);
  assert.equal(overview.metrics.ctr, 20);
  assert.equal(overview.metrics.roas, 25 / 300 * 100);
  assert.equal(overview.trend.length, 1);
  assert.deepEqual(overview.channels.map(row => row.channel), ['네이버 GFA', '네이버 SA']);
  const media = reportMediaProducts(sources, { ...periods, business: 'MKT' });
  assert.deepEqual(media.rows.map(row => row.media), ['네이버 SA']);
  assert.deepEqual(media.gaDaily.map(row => row.revenue), [25]);
  const noData = reportOverview(sources, { ...periods, endDate: '2026-12-06' });
  assert.equal(noData.metrics.revenue, null);
  assert.deepEqual(noData.trend, []);
});

test('04 캠페인 리포트는 시트 GA 전환을 집계하고 05는 매체 전환을 유지한다', () => {
  const report = { plans: new Map(), records: [by, { ...by, date: '2026-12-06' }] };
  const filters = { ...periods, campaign: 'WinterKids', mediaAdTypes: ['NV - SA'] };
  const summary = reportSummary(report, { ...filters, includeWeeklyGa: true });
  assert.equal(summary.metrics.purchases, 3);
  assert.equal(summary.metrics.mediaRevenue, 500);
  assert.equal(summary.metrics.cvr, 30);
  assert.equal(summary.metrics.mediaRoas, 500);
  assert.equal(summary.metrics.conversions, 1);
  assert.equal(summary.metrics.revenue, 25);
  assert.equal(summary.metrics.roas, 25);
  assert.equal(summary.weeklyGa[0].weekStart, '2026-11-30');
  assert.equal(summary.weeklyGa[1].sessions, 20);
  assert.equal(summary.weeklyGa[1].users, null);
  assert.deepEqual(reportSummary(report, filters).weeklyGa, []);
  const tableFilters = { campaign: filters.campaign, endDate: periods.endDate, mediaHistory: [] };
  assert.equal(reportMediaTable(report, { ...tableFilters, useGaConversions: true }).rows[0].revenue, 50);
  assert.equal(reportMediaTable(report, tableFilters).rows[0].revenue, 1000);
});

test('Hima WSP를 Sales에서 분리하고 리포트 간 광고비 합계를 유지한다', () => {
  const records = [
    row('2026-12-07', '메타', 'BY_PERF_261201_Hima_conversion_MT_RTG', { cost: 350 }),
    row('2026-12-07', '메타', 'BY_PERF_261201_HimaOther_conversion_MT_RTG', { cost: 150 }),
  ];
  const filters = { filterRows: [], campaigns: ['Sales'], mediaFilters: {} };
  const report = classifyReportSources(records, [], filters);
  assert.deepEqual(reportOptions(report).campaigns, ['Hima WSP', 'Sales']);
  assert.deepEqual(report.records.map(record => [record.campaign, record.mediaAdType]), [
    ['Hima WSP', 'MT - 전환'], ['Sales', 'MT - 전환'],
  ]);
  const campaign = 'Hima WSP';
  const summary = reportSummary(report, { ...periods, campaign, mediaAdTypes: ['MT - 전환'] });
  assert.equal(summary.metrics.cost, 350);
  assert.equal(summary.target.cost, null);
  const tableFilters = { campaign, endDate: periods.endDate, mediaHistory: [] };
  assert.equal(reportMediaTable(report, tableFilters).rows[0].cost, 350);
  assert.equal(reportMediaTable(report, { ...tableFilters, useGaConversions: true }).rows[0].cost, 350);
  const overall = reportSummary(report, { ...periods, campaign: 'all', mediaAdTypes: ['MT - 전환'] });
  assert.equal(overall.metrics.cost, reportOverview({ BY: records, BK: [] }, periods).metrics.cost);
  assert.equal(overall.metrics.cost, reportMediaProducts({ BY: records, BK: [] }, periods).rows[0].cost);
});

test('04 구분 필터가 BY·BK의 캠페인과 같은 매체의 광고비를 각각 집계한다', () => {
  const filters = { campaigns: ['Sales', 'WinterKids'], filterRows: [], mediaFilters: {} };
  const main = row('2026-12-07', '메타', 'BY_PERF_261201_Hima_conversion_MT_RTG', { cost: 350 });
  const kids = row('2026-12-07', '메타', 'BK_PERF_261201_Sales_conversion_MT_RTG', { cost: 150 });
  const report = { ...classifyReportSources([main], [kids], filters), skippedTabs: ['A_BY', 'A_BK'] };
  const byBrand = reportForBrand(report, 'BY');
  const bkBrand = reportForBrand(report, 'BK');
  assert.deepEqual(reportOptions(byBrand).campaigns, ['Hima WSP']);
  assert.deepEqual(reportOptions(bkBrand).campaigns, ['WinterKids']);
  assert.deepEqual(bkBrand.skippedTabs, ['A_BK']);

  const options = { ...periods, campaign: 'all', mediaAdTypes: ['MT - 전환'] };
  const byCost = reportSummary(byBrand, options).metrics.cost;
  const bkCost = reportSummary(bkBrand, options).metrics.cost;
  assert.equal(byCost, 350);
  assert.equal(bkCost, 150);
  assert.equal(byCost + bkCost, reportSummary(reportForBrand(report, 'all'), options).metrics.cost);
});

test('04 매체 데이터가 기간과 필터 안의 실적만 합산하고 같은 매체의 사업부 행을 합친다', () => {
  const main = row('2026-12-07', '네이버SA', 'MKT_WINTERKIDS', { cost: 100, gaRevenue: 50 });
  const perf = { ...main, business: 'PERF', cost: 200, gaRevenue: 100 };
  const other = { ...perf, mediaAdType: 'MT - 전환', cost: 900 };
  const outsidePeriod = { ...main, date: '2026-12-06', cost: 400 };
  const report = { plans: new Map(), records: [main, perf, other, outsidePeriod] };
  const filters = { campaign: 'all', startDate: main.date, endDate: main.date, mediaAdTypes: [main.mediaAdType],
    mediaHistory: [main, outsidePeriod], useGaConversions: true, combineBusinesses: true };
  const both = reportMediaTable(report, filters);
  assert.equal(both.rows.length, 1);
  assert.equal(both.rows[0].cost, 300);
  assert.equal(both.rows[0].roas, 50);
  assert.deepEqual(both.goalKpiRows.map(row => [row.business, row.cost, row.gaRevenue]), [['MKT', 100, 50], ['PERF', 200, 100]]);
  assert.deepEqual(both.dailyMedia.map(row => row.metricDate), [main.date, main.date]);
  assert.deepEqual(both.mediaHistory, [main]);
  assert.equal(reportMediaTable(report, { ...filters, business: 'PERF' }).weeklyTotal.cost, 200);
  assert.deepEqual(reportMediaTable(report, { ...filters, mediaAdTypes: [] }).rows, []);
  const cumulative = reportMediaTable(report, { ...filters, business: 'MKT', cumulative: true });
  assert.equal(cumulative.startDate, outsidePeriod.date);
  assert.equal(cumulative.businessProgress[0].actual.cost, 500);
  assert.equal(cumulative.rows[0].cost, 500);
  assert.equal(cumulative.dailyMedia.length, 2);
});

test('캠페인 소재의 기간과 GA 전환을 계산하고 유튜브 영상과 메타 소재만 포함한다', () => {
  const ad = { ...by, campaign: 'Sales', adName: 'Same name', tab: '메타', date: '2026-12-08' };
  const records = [
    ad, { ...ad, date: '2026-12-09', cost: 200, gaRevenue: 75 }, { ...ad, tab: '네이버SA' },
    { ...ad, date: '2026-12-06' }, { ...ad, campaign: 'WinterKids' },
    { ...ad, tab: '유튜브', adName: 'VID_Sales_A', mediaAdType: 'YT - VVC' },
    { ...ad, tab: '유튜브', adName: 'IMG_Sales_A', mediaAdType: 'YT - VVC' },
    { ...ad, tab: '구글SA', adName: 'VID_Sales_A', mediaAdType: 'YT - SA' },
    { ...ad, adName: '정산금액' },
  ];
  const rows = reportCampaignCreatives({ records }, { ...periods, campaign: 'Sales', mediaAdTypes: [ad.mediaAdType, 'YT - VVC', 'YT - SA'] });
  assert.deepEqual(rows.map(row => row.tab), ['메타', '유튜브']);
  assert.equal(rows[0].tab, '메타');
  assert.equal(rows[0].cost, 300);
  assert.equal(rows[0].gaRevenue, 100);
  assert.equal(rows[0].roas, 1000 / 300 * 100);
  assert.equal(rows[0].startDate, '2026-12-08');
  assert.equal(rows[0].endDate, '2026-12-09');
});
