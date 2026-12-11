import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateMetrics, getMetricPeriodChange } from './metrics.js';

test('통합 지표를 합계 기준으로 계산한다', () => {
  const result = calculateMetrics([
    { impressions: 1000, clicks: 100, cost: 50000, conversions: 10, revenue: 150000 },
    { impressions: 500, clicks: 50, cost: 30000, conversions: 5, revenue: 60000 },
  ]);

  assert.equal(result.ctr, 10);
  assert.equal(result.cpc, 80000 / 150);
  assert.equal(result.cvr, 10);
  assert.equal(result.cpa, 80000 / 15);
  assert.equal(result.roas, 210000 / 80000 * 100);
});

test('분모가 0이면 계산 지표는 0이다', () => {
  const result = calculateMetrics([{ impressions: 0, clicks: 0, cost: 0, conversions: 0, revenue: 0 }]);
  assert.equal(result.ctr, 0);
  assert.equal(result.cpc, 0);
  assert.equal(result.cvr, 0);
  assert.equal(result.cpa, 0);
  assert.equal(result.roas, 0);
});

test('비교 기간 증감은 절대 지표에 비율, 전환율과 ROAS에 퍼센트포인트를 사용한다', () => {
  assert.deepEqual(getMetricPeriodChange('cost', 125, 100), { value: 25, unit: '%' });
  assert.deepEqual(getMetricPeriodChange('ctr', 3, 2), { value: 1, unit: '%p' });
  assert.deepEqual(getMetricPeriodChange('vtr', 6, 2), { value: 4, unit: '%p' });
  assert.deepEqual(getMetricPeriodChange('mediaRoas', 120, 140), { value: -20, unit: '%p' });
  assert.deepEqual(getMetricPeriodChange('roas', 25, 0), { value: 25, unit: '%p' });
  assert.deepEqual(getMetricPeriodChange('clicks', 0, 0), { value: 0, unit: '%' });
  assert.equal(getMetricPeriodChange('clicks', 42, 0), null);
  assert.equal(getMetricPeriodChange('roas', 25, null), null);
});
