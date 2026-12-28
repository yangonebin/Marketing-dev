import test from 'node:test';
import assert from 'node:assert/strict';
import { gaCampaignNames, gaScope } from './ga-campaign.js';

function matches(utm, campaign, business='all') {
  const {dimensionFilter} = gaScope(new URLSearchParams({campaign,business}));
  const filters = dimensionFilter.andGroup?.expressions ?? [dimensionFilter];
  return filters.every(expr => {
    const {value} = (expr.notExpression ?? expr).filter.stringFilter;
    const match = new RegExp(value, 'i').test(utm);
    return expr.notExpression ? !match : match;
  });
}

test('GA UTM별 캠페인이 중복되지 않고 히마 예외와 BY Sales를 구분한다', () => {
  for (const [utm,expected] of [
    ['BY_PERF_261118_ALL_conversion_MT_RTG','Hima WSP'],
    ['BY_MKT_261216_Hima_traffic_MT_display','Hima WSP'],
    ['BY_PERF_GG_Search','Sales'],['BY_EC_260401_non_PERF_CT_dynamic','Sales'],
    ['BY_PERF_261201_Sales_conversion_NV_BSA','Sales'],
    ['BY_MKT_261008_InvisibleWhite_traffic_TS_display','InvisibleWhite'],
    ['BK_PERF_261105_Sales_conversion_mobon_display','WinterKids'],
    ['BK_MKT_261222_Kids_Bag_traffic_MT_display','Kids_Bag'],
  ]) {
    assert.deepEqual(gaCampaignNames('all').filter(name=>matches(utm,name)),[expected]);
  }
  assert.equal(matches('NU_EC_261117_26Winter_PERF_NV_BSA','Sales'),false);
});
test('사업부 우선순위와 필터 조합 검증', () => {
  assert.ok(matches('BY_EC_campaign','Sales','PERF'));
  assert.equal(matches('BY_MKT_PERF','Sales','PERF'),false);
  assert.equal(gaScope(new URLSearchParams('brand=BK&campaign=Sales')),null);
  assert.equal(gaScope(new URLSearchParams('campaign=invalid')),null);
  assert.equal(gaScope(new URLSearchParams()).sql('name'),'TRUE');
  const scope = gaScope(new URLSearchParams('business=MKT&campaign=Hima+WSP'));
  assert.match(scope.sql('campaign_name',true),/261118_ALL_CONVERSION_MT_RTG/);
  assert.match(scope.sql('campaign_name',true),/'MKT'/);
});
