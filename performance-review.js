import { reviewTotals } from './campaign-workbook.js';

const shift = (day, offset) => new Date(Date.parse(day) + offset * 86400000).toISOString().slice(0,10);
const metrics = [
  ['roas','매체 ROAS','%', 'purchases',5],
  ['gaRoas','GA ROAS','%', 'gaPurchases',5],
  ['cvr','매체 CVR','%', 'clicks',100],
  ['ctr','CTR','%', 'impressions',3000],
  ['cpc','CPC','원', 'clicks',100],
  ['cost','일평균 광고비','원'],
  ['revenue','일평균 매체 매출','원','purchases',5],
  ['gaRevenue','일평균 GA 매출','원','gaPurchases',5],
];

function compare(a,b,daysA,daysB) {
  if (Math.min(a.cost ?? 0,b.cost ?? 0) < 100000) return [];
  const changes = [];
  for (const [key,label,unit,base,min] of metrics) {
    if (base && (a[base] == null || b[base] == null)) continue;
    if (base && ((base === 'purchases' || base === 'gaPurchases') ? Math.max(a[base],b[base]) : Math.min(a[base],b[base])) < min) continue;
    if (key === 'cvr' && Math.max(a.purchases,b.purchases) < 5) continue;
    if (a[key] == null || b[key] == null) continue;
    const daily = ['cost','revenue','gaRevenue'].includes(key);
    const before = a[key] / (daily ? daysA : 1);
    const after = b[key] / (daily ? daysB : 1);
    if (before <= 0 || after < 0) continue;
    const delta = 100 * (after - before) / before;
    if (Math.abs(delta) >= 30) changes.push({label,unit,before,after,delta});
  }
  return changes;
}

export function performanceReview(reports, month, cutoff) {
  const start = month + '-01';
  const [year,number] = month.split('-').map(Number);
  const last = new Date(Date.UTC(year,number,0)).toISOString().slice(0,10);
  const end = cutoff < last ? cutoff : last;
  const prevEnd = shift(start,-1);
  const prevStart = prevEnd.slice(0,7) + '-01';
  const result = {start,end, skipped:reports.flatMap(r => r.skippedTabs ?? []),media:[],coverage:[]};
  if (end < start) return result;
  const periods = [[prevStart, end === last ? prevEnd : [prevEnd,shift(prevStart,Number(end.slice(-2))-1)].sort()[0], start,end]];
  // Compare each full seven-day block with its preceding seven days.
  for (let to=end; shift(to,-6)>=start; to=shift(to,-7)) {
    periods.push([shift(to,-13),shift(to,-7),shift(to,-6),to]);
  }
  const records = reports.flatMap(r => r.records.filter(row => row.date >= prevStart && row.date <= end));
  const days = (from,to) => 1 + (Date.parse(to)-Date.parse(from))/86400000;
  for (const [a,b,c,d] of periods) {
    const left = records.filter(row => row.date >= a && row.date <= b);
    const right = records.filter(row => row.date >= c && row.date <= d);
    const hasBoth = new Set(left.map(row => row.brand));
    const eligible = [...new Set(right.map(row => row.brand))].filter(key => hasBoth.has(key));
    result.coverage.push({a,b,c,d,eligible});
    const prior = reviewTotals(left);
    const current = reviewTotals(right);
    for (const [key,row] of current) {
      const old = prior.get(key);
      if (!old) continue;
      const changes = compare(old,row,days(a,b),days(c,d));
      if (!changes.length) continue;
      const name = row.brand + ' · ' + row.media;
      const efficiency = changes.filter(x => !x.label.startsWith('일평균'));
      const basis = efficiency.length ? efficiency : changes;
      const weight = efficiency.length ? 1 : 0.4;
      const score = weight * Math.sqrt(Math.min(old.cost,row.cost)) * Math.min(200,Math.max(...basis.map(x=>Math.abs(x.delta))));
      result.media.push({name,changes,a,b,c,d,score});
    }
  }
  const sorted = result.media.sort((x,y)=>y.score-x.score);
  const unique = new Map();
  for (const row of sorted) if (!unique.has(row.name)) unique.set(row.name,row);
  result.media = [...unique.values()].slice(0,8);
  return result;
}
