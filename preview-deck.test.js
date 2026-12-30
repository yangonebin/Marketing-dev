import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import { readCreativeDeck, resolvePreviews, resolveCatalogs, createPreviewLookup } from './preview-deck.js';

test('저장 이미지와 게재보고에서 광고명 대소문자만 무시하고 충돌 시 연결하지 않는다', () => {
  const row = {tab:'메타',adName:'IMG_Sales_Kidsbag_7'};
  const other = {...row,tab:'유튜브'};
  const catalog = {index:{메타:{IMG_Sales_kidsbag_7:'a.png'}}};
  const result = resolveCatalogs([catalog], [row,other], () => true);
  assert.equal(result.filenames.get(row),'a.png');
  assert.deepEqual(result.missing,[other]);
  const conflict = {index:{메타:{IMG_SALES_KIDSBAG_7:'b.png'}}};
  const blocked = resolveCatalogs([catalog,conflict,catalog], [row], () => true);
  assert.equal(blocked.filenames.size,0);
  assert.equal(blocked.missing.length,0);
  const source = new Map([['메타|IMG_Sales_kidsbag_7',{image:'a.png'}]]);
  assert.equal(resolvePreviews([source],[row,other]).get(row).image,'a.png');
  source.set('메타|IMG_SALES_KIDSBAG_7',{image:'b.png'});
  assert.equal(resolvePreviews([source],[row,other]).size,0);
  assert.equal(row.adName,'IMG_Sales_Kidsbag_7');
});

const box = (x,y) => `<a:off x="${x}" y="${y}"/><a:ext cx="100" cy="100"/>`;
const label = (x,y) => '<p:sp>'+box(x,y)+'<a:t>VID_Kids_test</a:t></p:sp>';
const pic = '<p:pic>'+box(0,100)+'<a:blip r:embed="rId3"/></p:pic>';
function deck(header,body) {
  return readCreativeDeck(zipSync({
    'ppt/slides/slide1.xml': strToU8('<p:sp>'+box(0,0)+'<a:t>'+header+'</a:t></p:sp>'+body),
    'ppt/slides/_rels/slide1.xml.rels': strToU8('<Relationship Id="rId3" Target="../media/image1.png"/>'),
    'ppt/media/image1.png': new Uint8Array([1]),
  }));
}
const key = '메타|VID_Kids_test';
test('BY SNS 위쪽 이름과 BK 메타 아래쪽 이름을 구분해 연결', () => {
  assert.equal(deck('SNS(전환)',label(0,0)+pic).get(key).relationship,'rId3');
  for (const grade of ['저학년','고학년']) {
    assert.equal(deck('메타 - '+grade,label(0,200)+pic).get(key).relationship,'rId3');
  }
  assert.equal(deck('메타',label(0,200)+pic+pic).get(key),null);
  assert.equal(deck('메타',label(0,200)+label(0,200)+pic).get(key),null);
});
test('유튜브 옆 열 이름 연결 및 타 매체 제외', () => {
  const body = label(600,100)+pic;
  assert.ok(deck('View : 유튜브 VVC',body).get('유튜브|VID_Kids_test'));
  assert.equal(deck('유튜브 디맨드젠',body).size,0);
  assert.equal(deck('GFA',body).size,0);
});
test('여러 게재보고에 동일 소재가 있으면 일치하는 이미지만 허용', () => {
  const row = {tab:'메타',adName:'VID_Kids_test'};
  const a = deck('메타',label(0,0)+pic);
  assert.equal(resolvePreviews([a,a],[row]).size,1);
  for (const other of [null,new Map([[key,null]]),new Map([[key,{image:'different'}]])]) {
    assert.equal(resolvePreviews([a,other],[row]).size,0);
  }
  assert.equal(resolvePreviews([a],[{...row,adName:'VID_Kids_test2'}]).size,0);
});
test('인증 실패 시 기존 실적 유지 및 중복 요청 방지', async () => {
  let calls=0;
  const lookup=createPreviewLookup(async () => { calls++; throw Error(); });
  await Promise.all([lookup(['test'],[]),lookup(['test'],[])]);
  assert.equal(calls,1);
});
