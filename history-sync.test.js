import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {scan,prepareChanges} from './history-sync.js';
import {decodeHistory,historySheet} from './history-sheet.js';

const history=['--------------- 2026년 12월 28일 월요일 ---------------','[운영] [오후 2:02] 영상 교체'];
const cursor={line:2,hash:createHash('sha256').update(JSON.stringify(history)).digest('hex')};
const next=['--------------- 2026년 12월 29일 화요일 ---------------','[운영] [오전 9:11] 교체 완료','보고서 갱신'];
const task={id:'t1',version:'v1',date:'2026-12-28',subject:'영상 교체',brand:'BK',stage:'요청',memo:'',due:''};

test('카톡 누적 재업로드는 제외하고 새 대화만 이어 붙인다',()=>{
  assert.deepEqual(scan(history,cursor).messages,[]);
  const lines=[...history,...history,...next];
  const result=scan(lines,cursor);
  assert.deepEqual(result.messages,[{line:6,date:'2026-12-29',text:'교체 완료\n보고서 갱신'}]);
  assert.deepEqual(scan(lines,result.cursor).messages,[]);
  assert.throws(()=>scan(['변경',...history],cursor));
  assert.throws(()=>scan([...history,'인식 불가'],cursor));
});

test('기존 완료 처리와 잘못된 버전·근거 행 구분',()=>{
  const {messages}=scan([...history,...next],cursor);
  const change={...task,stage:'완료',line:4};
  const [saved]=prepareChanges([change],[task],messages);
  assert.equal(saved.id,task.id);
  assert.notEqual(saved.version,task.version);
  assert.throws(()=>prepareChanges([{...change,version:'old'}],[task],messages));
  assert.throws(()=>prepareChanges([{...change,line:2}],[task],messages));
});

test('시트 추가·갱신·삭제와 처리 기준점을 가상 API로 검증',async t=>{
  const original=global.fetch;
  t.after(()=>{global.fetch=original});
  const values=[];
  global.fetch=async (url,options)=>{
    if (url.includes('oauth2') || url.includes('metadata.google.internal')) return Response.json({access_token:'test'});
    const body=options.body ? JSON.parse(options.body) : {};
    if (url.endsWith(':batchUpdate')) values.push(...body.requests[1].updateCells.rows.map(r=>r.values.map(x=>x.userEnteredValue.stringValue)));
    if (url.includes(':append?')) {
      assert.ok(url.includes('valueInputOption=RAW'));
      values.push(...body.values);
      return Response.json({updates:{updatedRows:body.values.length}});
    }
    return Response.json({values});
  };
  const credential=process.env.GOOGLE_APPLICATION_CREDENTIALS;
  delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
  t.after(()=>{if(credential)process.env.GOOGLE_APPLICATION_CREDENTIALS=credential});
  await historySheet.initialize(cursor);
  assert.deepEqual(decodeHistory(values).cursor,cursor);
  await historySheet.append([task],'수동');
  assert.deepEqual((await historySheet.read([],true)).items,[task]);
  const updated={...task,stage:'완료',version:'v2'};
  await historySheet.append([updated],'자동',cursor);
  assert.deepEqual(decodeHistory(values,[task]).items,[updated]);
  await historySheet.append([updated],'삭제');
  assert.deepEqual(decodeHistory(values,[task]).items,[]);
});
