import test from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8 } from 'fflate';
import { makeWorkbook } from './report-export.js';

test('매체와 GA 헤더, 숫자, 퍼센트 및 수식처럼 보이는 텍스트를 각각 보존한다', () => {
  const rows = [
    {header:true, cells:[{value:'매체 구매',span:2},{value:'GA 구매',span:2}]},
    {cells:['180,614','7.02%','=1+2','–'].map(value => ({value}))},
  ];
  const files = unzipSync(makeWorkbook([{name:'월별/표',rows},{name:'주간',rows}]));
  const xml = strFromU8(files['xl/worksheets/sheet1.xml']);
  assert.ok(files['xl/worksheets/sheet2.xml']);
  assert.ok(xml.includes('ref="C1:D1"'));
  assert.ok(xml.includes('<v>180614</v>'));
  assert.ok(xml.includes('<v>0.0702</v>'));
  assert.ok(xml.includes('<t>=1+2</t>'));
  assert.ok(!xml.includes('<f>'));
});

test('소재 이미지와 게재보고 링크를 각 시트의 올바른 행에 연결한다', () => {
  const image = { width: 80, height: 160, ext: 'jpg', bytes: new Uint8Array([1,2,3]) };
  const rows = [
    {header:true, cells:[{value:'이미지'}]},
    {cells:[{value:'미매칭'}]},
    {cells:[{value:''}], image},
    {cells:[{value:'게재보고'}]},
  ];
  const files = unzipSync(makeWorkbook([{name:'요약',rows:rows.slice(0,2)},
    {name:'소재',rows,links:[{url:'https://example.org/a?x=1&y=2'}]}]));
  const sheet = strFromU8(files['xl/worksheets/sheet2.xml']);
  assert.ok(sheet.includes('hyperlink ref="A4" r:id="rId1"'));
  assert.ok(sheet.includes('drawing r:id="rId2"'));
  assert.ok(sheet.includes('미매칭'));
  assert.ok(strFromU8(files['xl/worksheets/_rels/sheet2.xml.rels']).includes('x=1&amp;y=2'));
  assert.ok(strFromU8(files['xl/drawings/drawing2.xml']).includes('<xdr:row>2</xdr:row>'));
  assert.deepEqual(files['xl/media/preview2_1.jpg'],image.bytes);
});

test('GA 실적은 보존하고 결측 지표만 숫자 0으로 표시하며 여백은 무테로 둔다', () => {
  const rows = [['일자','구매','매출','ROAS','비고'],['합계','1,510','308,978,548','232%',''],['12/02','–','','—',''],['','','','','']]
    .map((values,i)=>({header:i===0,total:i===1,cells:values.map(value=>({value}))}));
  const files = unzipSync(makeWorkbook([{name:'GA',rows}]));
  const sheet = strFromU8(files['xl/worksheets/sheet1.xml']);
  assert.match(sheet, /<v>1510<\/v>.*<v>308978548<\/v>.*<v>2.32<\/v>/);
  assert.equal(sheet.match(/<v>0<\/v>/g).length,3);
  assert.doesNotMatch(sheet, /r="E3"|r="B4"/);
  assert.match(strFromU8(files['xl/styles.xml']), /<cellXfs [^>]+><xf [^>]*borderId="0"/);
});
