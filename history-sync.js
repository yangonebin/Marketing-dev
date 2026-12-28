import {createHash,randomUUID} from 'node:crypto';
import {readFileSync,existsSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {historySheet,sheetRequest,validTask,summaryTitle} from './history-sheet.js';

const digest = rows => createHash('sha256').update(JSON.stringify(rows)).digest('hex');
export function scan(lines, previous) {
  if (!Number.isInteger(previous.line) || previous.line < 1 || previous.line > lines.length ||
      digest(lines.slice(0,previous.line)) !== previous.hash) throw Error('기존 원문 변경 감지. 누적 행을 확인하세요');
  const seen = new Set(), messages = [];
  let date, current;
  function finish() {
    if (!current) return;
    const key = digest([current.date,current.header,current.text.trim()]);
    if (current.line > previous.line && !seen.has(key)) {
      const {line,date,text} = current;
      messages.push({line,date,text:text.trim()});
    }
    seen.add(key);
    current = null;
  }
  for (const [i,raw] of lines.entries()) {
    const line = raw.trim();
    const day = line.match(/^-+\s*(\d{4})년\s*(\d+)월\s*(\d+)일/);
    const msg = line.match(/^(\[.+?\] \[(?:오전|오후) \d+:\d{2}\])\s*(.*)$/);
    if (day || msg || i === previous.line || /님과 카카오톡 대화$|^저장한 날짜\s*[:：]/.test(line)) finish();
    if (day) date = [day[1],day[2].padStart(2,'0'),day[3].padStart(2,'0')].join('-');
    else if (msg && date) current = {line:i+1,date,header:msg[1],text:msg[2]};
    else if (current && line) current.text += '\n'+line;
  }
  finish();
  if (lines.length > previous.line && !lines.slice(previous.line).some(line=>/^\[.+?\] \[(오전|오후) \d+:\d{2}\]/.test(line.trim()))) throw Error('새 행에 카톡 메시지 형식이 없습니다');
  return {cursor:{line:lines.length,hash:digest(lines)},messages};
}

export function prepareChanges(changes,items,messages) {
  const updated = new Set();
  return changes.map(change=>{
    const old = items.find(item=>item.id===change.id);
    if (change.id && (!old || old.version !== change.version || updated.has(old.id))) throw Error('업무 버전 또는 중복 확인 필요');
    if (old) updated.add(old.id);
    const {date,brand,stage,subject,memo,due=''} = change;
    const item = {date,brand,stage,subject,memo,due,id:old?.id || randomUUID(),version:randomUUID()};
    if (!validTask(item) || !messages.some(m=>m.line===change.line && (old || m.date===date))) throw Error('업무 항목 또는 근거 행 불일치');
    if (!old && items.some(t=>t.date===date && t.subject===subject && t.brand===brand)) throw Error('중복 업무 확인 필요');
    if (!old) items.push(item);
    return item;
  });
}

async function run(mode) {
  const metadata = await sheetRequest('?fields=sheets(properties(sheetId,title))');
  const source = metadata.sheets.find(s=>s.properties.sheetId===825163447)?.properties;
  if (source?.title !== '업무 히스토리') throw Error('원문 탭 ID 또는 이름 확인 필요');
  const {values=[]} = await sheetRequest('/values/'+encodeURIComponent("'업무 히스토리'!A:A")+'?valueRenderOption=UNFORMATTED_VALUE');
  const lines = values.map(row=>String(row[0]??''));
  if (mode==='init') {
    if (metadata.sheets.some(s=>s.properties.title===summaryTitle)) throw Error('기존 요약 탭 유지');
    const line=19771;
    if (lines.length<line || !lines[line-1].includes('[오후 2:02] 동영상')) throw Error('기준 행 확인 필요');
    await historySheet.initialize({line,hash:digest(lines.slice(0,line))});
  }
  const file='.dashboard-data/work-history.json';
  const state=await historySheet.read(existsSync(file)?JSON.parse(readFileSync(file,'utf8')):[],true);
  if (!state.cursor) throw Error('동기화 기준점 없음');
  const pending=scan(lines,state.cursor);
  if (mode==='pending' || mode==='init') {
    console.log(JSON.stringify({...pending,previous:state.cursor.hash,items:pending.messages.length ? state.items : undefined}));
    return;
  }
  if (mode!=='apply') throw Error('pending 또는 apply를 지정하세요');
  const input=JSON.parse(readFileSync(0,'utf8').replace(/^\uFEFF/,''));
  if (input.previous!==state.cursor.hash || input.hash!==pending.cursor.hash || state.cursor.line===pending.cursor.line) throw Error('처리 구간이 바뀌었거나 새 행이 없습니다');
  const changes=prepareChanges(input.changes,state.items,pending.messages);
  await historySheet.append(changes,'자동',pending.cursor);
  const saved=await historySheet.read([],true);
  if (saved.cursor?.hash!==pending.cursor.hash || changes.some(c=>!saved.items.some(t=>t.version===c.version))) throw Error('반영 결과 검증 실패');
  console.log('검증 완료',changes.length,'건');
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  run(process.argv[2]).catch(error=>{
    console.error(/^[가-힣]/.test(error.message) ? error.message : '인증·연결 또는 입력 형식 확인 필요');
    process.exitCode=1;
  });
}
