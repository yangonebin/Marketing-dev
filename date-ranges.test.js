import test from 'node:test';
import assert from 'node:assert/strict';
import { getCalendarMonth, getCalendarProgress, getComparisonDateRange, getOperationDate, getSelectedCampaignPeriod } from './date-ranges.js';

test('전주 동요일은 기준 기간을 7일 전으로 이동한다', () => {
  assert.deepEqual(getComparisonDateRange('2026-08-24', '2026-08-26', 'previous-weekday'), {
    start: '2026-08-17',
    end: '2026-08-19',
  });
});

test('전월 동요일은 요일을 유지하며 기준 기간을 4주 전으로 이동한다', () => {
  assert.deepEqual(getComparisonDateRange('2026-08-24', '2026-08-26', 'previous-month-weekday'), {
    start: '2026-07-27',
    end: '2026-07-29',
  });
});

test('캠페인과 월 진척률은 종료일을 포함한 달력 일수로 계산한다', () => {
  assert.deepEqual(getCalendarProgress('2026-12-03', '2026-12-01', '2026-12-28'), {
    campaign: 3 / 28 * 100,
    month: 3 / 31 * 100,
  });
  assert.equal(getCalendarProgress('2026-12-31', '2026-11-15', '2026-12-19').campaign, 100);
  assert.equal(getCalendarProgress('2026-12-03', '2026-12-05', '2026-12-19').campaign, 0);
  assert.deepEqual(getCalendarProgress('2028-02-29'), { campaign: null, month: 100 });
});

test('조회 시작일의 달 전체 기간은 연도 경계와 윤년을 반영한다', () => {
  assert.deepEqual(getCalendarMonth('2026-10-01'), { start: '2026-10-01', end: '2026-10-31' });
  assert.deepEqual(getCalendarMonth('2026-12-15'), { start: '2026-12-01', end: '2026-12-31' });
  assert.deepEqual(getCalendarMonth('2028-02-29'), { start: '2028-02-01', end: '2028-02-29' });
  assert.equal(getCalendarMonth(null), null);
});

test('선택 캠페인은 사업부별 시작일을 사용하고 계획일이 없으면 첫 실적일을 사용한다', () => {
  const rows = [
    { campaign: 'Diafuse', business: 'PERF', operationStart: '12월 3일', firstRecordedDate: '2026-12-05' },
    { campaign: 'Diafuse', business: 'PERF', operationStart: '2026. 11. 27.' },
    { campaign: 'Diafuse', business: 'MKT', firstRecordedDate: '2026-10-15' },
    { campaign: 'Other', business: 'PERF', operationStart: '2026-01-01' },
    { campaign: 'Future', business: 'PERF', operationStart: '2026-12-16' },
  ];
  const scope = { campaign: 'Diafuse', business: 'PERF', yesterday: '2026-12-13' };
  assert.deepEqual(getSelectedCampaignPeriod(rows, scope), { start: '2026-11-27', end: '2026-12-13' });
  assert.deepEqual(getSelectedCampaignPeriod(rows, { ...scope, business: 'MKT' }), { start: '2026-10-15', end: '2026-12-13' });
  assert.deepEqual(getSelectedCampaignPeriod(rows, { ...scope, business: 'all' }), { start: '2026-10-15', end: '2026-12-13' });
  assert.equal(getSelectedCampaignPeriod(rows, { ...scope, campaign: 'all' }), null);
  assert.equal(getSelectedCampaignPeriod(rows, { ...scope, campaign: 'Future' }), null);
  assert.equal(getOperationDate('12월 29일', '2027-01-02'), '2026-12-29');
  assert.equal(getOperationDate('2026년 2월 30일', '2026-02-01'), null);
});
