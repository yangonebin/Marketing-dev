import { randomUUID } from 'node:crypto';
import { getGoogleAccessToken } from './google-token.js';

export const historyDocument = '1AJpOzH3wc3NNxpgaJXPE5F7bshoqLM8L5B9bbadDHK4';
export const summaryTitle = '업무 히스토리_요약';
const fields = ['업무일','브랜드','상태','제목','요약','확인일','ID','버전','구분','처리행','원문검증값','갱신시각'];
const endpoint = 'https://sheets.googleapis.com/v4/spreadsheets/' + historyDocument;
const range = encodeURIComponent("'" + summaryTitle + "'!A:L");
const validDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
export function validTask(t) {
  return !!t.id && !!t.version && validDate(t.date) && (t.due === '' || validDate(t.due)) &&
    ['공통','BY','BK'].includes(t.brand) && ['요청','완료','추후 확인'].includes(t.stage) &&
    typeof t.subject === 'string' && !!t.subject.trim() && t.subject.length <= 120 &&
    typeof t.memo === 'string' && t.memo.length <= 5000;
}

export async function sheetRequest(path, body) {
  const token = await getGoogleAccessToken('https://www.googleapis.com/auth/spreadsheets' + (body ? '' : '.readonly'));
  const response = await fetch(endpoint + path, {
    method: body ? 'POST' : 'GET', headers: {Authorization:'Bearer ' + token, 'Content-Type':'application/json'},
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error('업무 시트 요청 실패 HTTP ' + response.status);
  return response.json();
}

export function decodeHistory(values, local = []) {
  if (!fields.every((key,i)=>values[0]?.[i] === key)) throw new Error('요약 탭 헤더 불일치');
  const tasks = new Map(local.map(item=>[item.id,item]));
  let cursor;
  for (const [date,brand,stage,subject,memo='',due='',id,version,kind,line,hash] of values.slice(1)) {
    if (kind === '동기화') { cursor = {line:Number(line),hash}; continue; }
    if (kind === '삭제') { tasks.delete(id); continue; }
    const task = {date,brand,stage,subject,memo,due,id,version};
    if (!validTask(task)) throw new Error('요약 탭의 업무 형식을 확인해 주세요');
    tasks.set(id,task);
  }
  return {items:[...tasks.values()].sort((a,b)=>b.date.localeCompare(a.date)),cursor};
}

function marker(cursor) {
  return ['','','','','','','',randomUUID(),'동기화',String(cursor.line),cursor.hash,new Date().toISOString()];
}

let cache;
export const historySheet = {
  async read(local=[],fresh=false) {
    if (fresh || !cache || Date.now() >= cache.until) {
      const {values} = await sheetRequest('/values/' + range);
      cache = {until:Date.now()+15000,values};
    }
    return decodeHistory(cache.values,local);
  },
  async initialize(cursor) {
    const sheetId = 12282026;
    const rows = [fields,marker(cursor)].map(row=>({values:row.map(stringValue=>({userEnteredValue:{stringValue}}))}));
    await sheetRequest(':batchUpdate',{requests:[
      {addSheet:{properties:{title:summaryTitle,sheetId,gridProperties:{frozenRowCount:1}}}},
      {updateCells:{start:{sheetId,rowIndex:0,columnIndex:0},rows,fields:'userEnteredValue'}},
    ]});
    cache = null;
  },
  async append(tasks,kind,cursor) {
    const values = tasks.map(t=>[t.date,t.brand,t.stage,t.subject,t.memo,t.due,t.id,t.version,kind,'','',new Date().toISOString()]);
    if (cursor) values.push(marker(cursor));
    const result = await sheetRequest('/values/'+range+':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS',{values});
    cache = null;
    if (result.updates?.updatedRows !== values.length) throw new Error('요약 기록 수 불일치');
  },
};
