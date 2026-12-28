// Shared UTM rules for GA4 sessionCampaignName and BigQuery session campaigns.
// Only these fixed patterns enter SQL. Query-string values never enter SQL.
const by = '^BY[_-]';
const bk = '^BK[_-]';
const bag = 'KIDS[ _-]*BAG';
const byProducts = {
  'Hima WSP': '(^|[_ -])HIMA([ _-]*WSP)?([ _-]|$)|^BY_PERF_261118_ALL_CONVERSION_MT_RTG$',
  Stonemaster: 'STONE[ _-]*MASTER',
  Diafuse: 'DIA[ _-]*FUSE',
  Toughshield: 'TOUGH[ _-]*SHIELD',
  InvisibleWhite: 'INVISIBLE[ _-]*WHITE',
  Skyweb: 'SKY[ _-]*WEB',
};
const brands = { BY: [by], BK: [bk], other: ['!'+by, '!'+bk] };
const campaigns = new Map();
const excluded = [];
for (const [name, pattern] of Object.entries(byProducts)) {
  campaigns.set(name, { brand: 'BY', rules: [by, pattern, ...excluded] });
  excluded.push('!'+pattern);
}
campaigns.set('Sales', { brand: 'BY', rules: [by, ...excluded] });
campaigns.set('Kids_Bag', { brand: 'BK', rules: [bk, bag] });
campaigns.set('WinterKids', { brand: 'BK', rules: [bk, '!'+bag] });

export function gaCampaignNames(brand) {
  return [...campaigns].filter(([,v])=>brand === 'all' || v.brand === brand).map(([key])=>key);
}

export function gaScope(params) {
  const brand = params.get('brand') || 'all';
  const campaign = params.get('campaign') || 'all';
  const business = params.get('business') || 'all';
  const entry = campaigns.get(campaign);
  if ((brand !== 'all' && !Object.hasOwn(brands,brand)) ||
      (campaign !== 'all' && (!entry || (brand !== 'all' && entry.brand !== brand)))) return null;
  const rules = entry?.rules ?? brands[brand] ?? [];
  const unit = business === 'MKT' ? ['MKT'] : business === 'PERF' ? ['PERF|_EC_', '!MKT'] : ['MKT|PERF|_EC_'];
  const condition = rule => ({ negative: rule.startsWith('!'), pattern: rule.replace(/^!/, '') });
  const sql = (field, includeUnit=false) => (includeUnit ? [...rules,...unit] : rules).map(condition)
    .map(({negative,pattern}) => (negative ? 'NOT ' : '')+"REGEXP_CONTAINS(UPPER(COALESCE("+field+", '')), '"+pattern+"')")
    .join(' AND ') || 'TRUE';
  const expressions = [...unit,...rules].map(condition).map(({negative,pattern})=>{
    const filter = {filter:{fieldName:'sessionCampaignName',stringFilter:{matchType:'PARTIAL_REGEXP',value:pattern,caseSensitive:false}}};
    return negative ? {notExpression:filter} : filter;
  });
  return {
    sql, dimensionFilter: expressions.length === 1 ? expressions[0] : {andGroup:{expressions}},
    segmented: rules.length > 0 || business !== 'all',
  };
}
