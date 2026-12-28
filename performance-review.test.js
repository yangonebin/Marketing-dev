import test from 'node:test';
import assert from 'node:assert/strict';
import { performanceReview } from './performance-review.js';

const sample = (date,extra={}) => ({
  date, brand:'BY', business:'PERF', campaign:'Winter', kpi:'전환', tab:'메타', mediaAdType:'MT - 전환',
  adName:'IMG_A', cost:200000, clicks:200, impressions:10000, purchases:10, revenue:400000, ...extra,
});
const review = records => performanceReview([{records}],'2026-12','2026-12-14');

test('전월 동기간 합산 ROAS와 GA 구분, 마감 이후 제외', () => {
  const result=review([sample('2026-11-01'),sample('2026-11-03',{cost:600000}),
    sample('2026-12-01',{cost:800000,revenue:1600000}),
    sample('2026-12-15',{cost:9000000}),sample('2026-11-20',{cost:9900000})]);
  assert.ok(!('creative' in result));
  const rows = result.media;
  assert.equal(rows.length,1);
  const change=rows[0].changes.find(x=>x.label==='매체 ROAS');
  assert.equal(change.before,100);
  assert.equal(change.after,200);
  assert.equal(rows[0].changes.some(x=>x.label==='GA ROAS'),false);
  assert.equal(rows[0].b,'2026-11-14');
});

test('카톡·전월 데이터가 없어도 7일간 실적 하락 감지, 저비용 제외',()=>{
  const records=[sample('2026-12-01'),sample('2026-12-08',{revenue:0,purchases:0})];
  const result=review(records);
  assert.equal(result.media[0].changes[0].delta,-100);
  assert.equal(result.media[0].c,'2026-12-08');
  assert.equal(review(records.map(row=>({...row,cost:5000}))).media.length,0);
  assert.equal(result.media[0].name,'BY · 메타');
});

test('서로 다른 상품·소재·캠페인도 동일 매체라면 합산한 뒤 비교',()=>{
  const rows = [sample('2026-11-01',{tab:'구글SA',revenue:0}),
    sample('2026-11-02',{tab:'유튜브',campaign:'Second',business:'MKT',adName:'VID_A',revenue:800000}),
    sample('2026-12-01',{tab:'구글PMAX',cost:400000,revenue:400000})];
  const result=review(rows);
  assert.equal(result.media.length,1);
  assert.equal(result.media[0].name,'BY · 구글');
  assert.equal(result.media[0].changes[0].delta,-50);
});

test('브랜드 간 교차 비교 및 누락 값을 0으로 간주하는 오류 방지',()=>{
  const left=sample('2026-11-01');
  assert.equal(review([left,sample('2026-12-01',{brand:'BK',revenue:0})]).media.length,0);
  assert.equal(review([left,sample('2026-12-01',{revenue:null})]).media.length,0);
  assert.equal(review([left,sample('2026-12-01',{revenue:510000})]).media.length,0);
});
