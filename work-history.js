const root = document.querySelector('#work-history');
const get = selector => root.querySelector(selector);
const dialog = get('dialog');
const form = get('form');
const search = get('#work-search');
const selectedDays = new Set();
const list = get('#work-list');
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
let items = [];
let filter = '전체';
let brand = '통합';
const range = get('#work-range');
let month = '';
const latestMonth = () => items.reduce((latest, item) => item.date > latest ? item.date : latest, '').slice(0,7) || today().slice(0,7);
const brandOf = row => row.brand || row.subject.match(/^(BY|BK) *·/)?.[1] || '공통';
const inBrand = row => brand === '통합' || brandOf(row) === brand || brandOf(row) === '공통';
const titleOf = row => row.subject.replace(/^(BY·BK|공통|BY|BK) *· */, '');
for (const button of get('#work-brands').querySelectorAll('button')) {
  button.onclick = () => {
    brand = button.textContent;
    for (const tab of get('#work-brands').querySelectorAll('button')) tab.setAttribute('aria-pressed', tab === button);
    render();
  };
}
range.onchange = () => {
  month = range.value || latestMonth();
  selectedDays.clear();
  render();
};

function syncMonths() {
  if (!month) month = latestMonth();
  const active = range.value || (range.dataset.ready ? '' : month);
  const months = new Set(items.map(item => item.date.slice(0,7)));
  const end = [today().slice(0,7), latestMonth()].sort().at(-1);
  const cursor = new Date('2026-09-01T00:00:00Z');
  while (cursor.toISOString().slice(0,7) <= end) {
    months.add(cursor.toISOString().slice(0,7));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  months.add(month);
  const choices = ['', ...[...months].sort()];
  if (Array.from(range.options, opt => opt.value).join(',') !== choices.join(',')) {
    range.replaceChildren();
    for (const key of choices) append(range,'option',key || '전체 기간').value = key;
  }
  range.value = active;
  range.dataset.ready = 'true';
}
let editing;
let sequence = 0;

function append(parent, tag, text, action) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (action) node.onclick = action;
  parent.append(node);
  return node;
}

async function request(method, body, path = '/api/work-history') {
  const response = await fetch(path, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '업무 처리에 실패했습니다.');
  return data;
}

export async function loadHistory() {
  get('#work-upload').hidden = true;
  fetch('/api/account').then(response => response.json()).then(account => {
    get('#work-upload').hidden = !account.canImportHistory;
  }).catch(() => {});
  const current = ++sequence;
  list.textContent = '기록을 불러오는 중…';
  try {
    const data = await request('GET');
    if (current !== sequence) return;
    items = data;
    resetFilters();
  } catch {
    if (current !== sequence) return;
    items = [];
    list.textContent = '기록을 불러오지 못했습니다. ';
    append(list, 'button', '다시 시도', loadHistory);
  }
}

async function refreshSharedHistory() {
  if (root.hidden || document.hidden || get('#work-import').open || dialog.open) return;
  const current = ++sequence;
  try {
    const data = await request('GET');
    if (current !== sequence || dialog.open || root.hidden) return;
    if (mediaReview.open) loadPerformance();
    if (data.length !== items.length || data.some((item, i) => item.version !== items[i].version)) {
      items = data;
      render();
    }
  } catch {
    // Keep the last successful list and retry on the next refresh.
  }
}

setInterval(refreshSharedHistory, 10000);
document.addEventListener('visibilitychange', refreshSharedHistory);

function toggleDay(key) {
  if (selectedDays.has(key)) selectedDays.delete(key);
  else selectedDays.add(key);
  render();
}

function moveMonth(offset) {
  const date = new Date(month + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + offset);
  const target = date.toISOString().slice(0,7);
  if (!Array.from(range.options).some(option => option.value === target)) return;
  month = target;
  if (range.value) {
    range.value = month;
    selectedDays.clear();
  }
  render();
}

function renderCalendar(rows, now) {
  const grid = get('#work-grid');
  const [year, number] = month.split('-');
  get('#work-month').textContent = year + '년 ' + Number(number) + '월';
  get('#work-prev').disabled = month === range.options[1].value;
  get('#work-next').disabled = month === range.options[range.options.length-1].value;
  get('#work-all').textContent = selectedDays.size ? '선택 해제 · ' + selectedDays.size + '일' : '전체 날짜';
  const counts = new Map();
  for (const { date } of rows) counts.set(date, (counts.get(date) || 0) + 1);
  grid.replaceChildren();
  for (const name of '일월화수목금토') append(grid, 'span', name);
  const date = new Date(month + '-01T00:00:00Z');
  const start = date.getUTCDay();
  for (let i = 0; i < start; i++) append(grid, 'span', '');
  while (date.getUTCMonth() === Number(number) - 1) {
    const key = date.toISOString().slice(0, 10);
    const count = counts.get(key) || 0;
    const button = append(grid, 'button', date.getUTCDate(), () => toggleDay(key));
    button.setAttribute('aria-label', key + ' 업무 ' + count + '건');
    button.setAttribute('aria-pressed', selectedDays.has(key));
    if (key === now) button.setAttribute('aria-current', 'date');
    if (count) append(button, 'small', count + '건');
    date.setUTCDate(date.getUTCDate() + 1);
  }
}

get('#work-prev').onclick = () => moveMonth(-1);
get('#work-next').onclick = () => moveMonth(1);
get('#work-all').onclick = () => { selectedDays.clear(); render(); };

function render() {
  syncMonths();
  renderReview();
  const now = today();
  const query = search.value.trim().toLowerCase();
  const searched = items.filter(item => inBrand(item) &&
    [item.subject, item.memo].some(value => value.toLowerCase().includes(query)));
  const due = item => item.stage !== '완료' && item.due && item.due <= now;
  const accepts = (item, key) => key === '전체' || item.stage === key || (key === '확인일 도래' && due(item));
  renderCalendar(searched.filter(item => accepts(item, filter)), now);
  const matches = searched.filter(item => selectedDays.size ? selectedDays.has(item.date) : item.date.startsWith(range.value));
  const filters = get('#work-filters');
  filters.replaceChildren();
  list.replaceChildren();
  for (const key of ['전체', '요청', '추후 확인', '완료', '확인일 도래']) {
    const rows = matches.filter(item => accepts(item, key));
    const button = append(filters, 'button', key + '  ' + rows.length, () => { filter = key; render(); });
    button.setAttribute('aria-pressed', key === filter);
    if (key !== filter) continue;
    if (!rows.length) append(list, 'p', items.length ? '조건에 맞는 업무가 없습니다.' : '등록된 업무가 없습니다. 업무 등록을 눌러 첫 기록을 남겨보세요.');
    let previous;
    for (const item of rows.sort((a,b) => b.date.localeCompare(a.date))) {
      if (previous !== item.date) append(list, 'h3', item.date);
      previous = item.date;
      const card = append(list, 'article', '');
      const row = append(card, 'div', '');
      row.className = 'work-row';
      append(row, 'b', item.stage).dataset.stage = item.stage;
      append(row, 'strong', brandOf(item) + ' · ' + titleOf(item));
      if (item.due && item.stage !== '완료') {
        append(row, 'small', (item.due < now ? '기한 지남 · ' : '확인 · ') + item.due).classList.toggle('due', Boolean(due(item)));
      }
      const reopen = item.stage === '완료';
      append(row, 'button', reopen ? '요청' : '완료 처리', async event => {
        event.target.disabled = true;
        try { await save('PUT', { ...item, stage: reopen ? '요청' : '완료' }); }
        catch (error) { alert(error.message); event.target.disabled = false; }
      });
      append(row, 'button', '수정', () => openEditor(item));
      if (item.memo) append(card, 'p', displayMemo(item.memo));
    }
  }
}

function openEditor(item) {
  editing = item;
  form.reset();
  form.elements.date.value = [...selectedDays].at(-1) || today();
  if (item) for (const key of ['date','due','stage','subject','memo']) form.elements[key].value = item[key];
  get('#work-heading').textContent = item ? '업무 수정' : '업무 등록';
  get('#work-delete').hidden = !item;
  get('[role=alert]').textContent = '';
  dialog.showModal();
  form.elements.brand.value = item ? brandOf(item) : brand === '통합' ? '공통' : brand;
  if (item) form.elements.subject.value = titleOf(item);
  form.elements.subject.focus();
}

function resetFilters(target = latestMonth()) {
  selectedDays.clear();
  month = target;
  search.value = '';
  syncMonths();
  range.value = month;
  filter = '전체';
  render();
}

async function save(method, body) {
  const data = await request(method, body);
  ++sequence;
  items = data;
  if (method === 'POST') resetFilters(body.date.slice(0,7));
  else render();
}

async function submit(method) {
  const body = { ...editing, ...Object.fromEntries(new FormData(form)) };
  const buttons = form.querySelectorAll('button');
  buttons.forEach(button => button.disabled = true);
  try {
    await save(method, body);
    dialog.close();
  } catch (error) { get('[role=alert]').textContent = error.message; }
  finally { buttons.forEach(button => button.disabled = false); }
}

form.onsubmit = event => { event.preventDefault(); submit(editing ? 'PUT' : 'POST'); };
get('#work-delete').onclick = () => { if (confirm('이 업무 기록을 삭제할까요?')) submit('DELETE'); };
get('#work-add').onclick = () => openEditor();
get('#work-cancel').onclick = () => dialog.close();
get('#work-reset').onclick = () => resetFilters();
get('#work-today').onclick = () => {
  month = today().slice(0,7);
  range.value = month;
  selectedDays.clear();
  toggleDay(today());
};
search.oninput = render;


const picker = get('#work-file');
const preview = get('#work-import');
const period = get('#work-period');
const keyword = get('#work-keyword');
const candidates = get('#work-candidates');
const commit = get('#work-commit');
let messages = [];

function parseKakao(text) {
  const result = [];
  let date, current;
  for (const line of text.split(/\r?\n/)) {
    const header = line.match(/^-+\s*(\d{4})년\s*(\d+)월\s*(\d+)일.*-+\s*$/);
    if (header) {
      date = [header[1], header[2].padStart(2,'0'), header[3].padStart(2,'0')].join('-');
      current = null;
      continue;
    }
    const message = line.match(/^\[.+?\] \[(?:오전|오후) \d+:\d{2}\]\s*(.*)$/);
    if (message && date) {
      current = { date, memo: message[1], stage: '요청', due: '' };
      result.push(current);
    } else if (current) current.memo += '\n' + line;
  }
  for (const row of result) row.memo = row.memo.trim();
  return result.reverse().filter(row => row.memo && !/^(사진|동영상|이모티콘|삭제된 메시지입니다\.)$/.test(row.memo));
}

function updateCount() {
  const count = messages.filter(row => row.selected).length;
  commit.textContent = count + '건 등록';
  commit.disabled = !count || count > 100;
}

function showMessages() {
  candidates.replaceChildren();
  const query = keyword.value.trim().toLowerCase();
  for (const row of messages) {
    if (!row.date.startsWith(period.value) || !row.memo.toLowerCase().includes(query)) continue;
    const card = append(candidates, 'div', '');
    const label = append(card, 'label', '');
    const check = append(label, 'input', '');
    check.type = 'checkbox';
    check.checked = !!row.selected;
    check.onchange = () => { row.selected = check.checked; updateCount(); };
    append(label, 'strong', row.date);
    const group = append(card, 'select', '');
    group.className = 'import-brand';
    group.setAttribute('aria-label','등록 브랜드');
    for (const name of ['공통','BY','BK']) append(group,'option',name);
    group.value = row.brand ??= brand === '통합' ? '공통' : brand;
    group.onchange = () => row.brand = group.value;
    const stage = append(card, 'select', '');
    stage.setAttribute('aria-label', '등록 상태');
    for (const name of ['요청','추후 확인','완료']) append(stage,'option',name);
    stage.value = row.stage;
    stage.onchange = () => row.stage = stage.value;
    append(label, 'span', row.memo);
    if (row.memo.length > 5000) {
      check.disabled = true;
      append(card, 'small', '5,000자 초과 · 직접 등록해 주세요.');
    }
  }
  if (!candidates.childElementCount) append(candidates, 'p', '검색 결과가 없습니다.');
  candidates.scrollTop = 0;
  updateCount();
}

get('#work-upload').onclick = () => picker.click();
picker.onchange = async () => {
  const file = picker.files[0];
  picker.value = '';
  if (!file) return;
  if (!/\.txt$/i.test(file.name) || file.size > 10 * 1024 * 1024) return alert('10MB 이하의 카카오톡 TXT 파일을 선택해 주세요.');
  try {
    messages = parseKakao(new TextDecoder('utf-8', { fatal:true }).decode(await file.arrayBuffer()));
    if (!messages.length) throw new Error();
    period.replaceChildren();
    for (const key of new Set(messages.map(row => row.date.slice(0,7)))) append(period,'option',key);
    keyword.value = '';
    showMessages();
    preview.showModal();
  } catch { alert('카카오톡 PC 대화 내보내기 형식의 UTF-8 TXT 파일을 확인해 주세요.'); }
};
period.onchange = () => {
  for (const row of messages) row.selected = false;
  showMessages();
};
keyword.oninput = showMessages;
get('#work-dismiss').onclick = () => preview.close();
preview.onclose = () => { messages = []; candidates.replaceChildren(); keyword.value = ''; };
commit.onclick = async () => {
  const records = messages.filter(row => row.selected).map(({date, stage, memo, brand}) => ({
    date, stage, memo, brand, due:'', subject: Array.from(memo.split('\n')[0]).slice(0,48).join(''),
  }));
  commit.disabled = true;
  try {
    const result = await request('POST', {records}, '/api/work-history/import');
    ++sequence;
    items = result.items;
    preview.close();
    resetFilters(records[0].date.slice(0,7));
    alert(result.added + '건 등록 · 중복 ' + (records.length - result.added) + '건 제외');
  } catch (error) { alert(error.message); updateCount(); }
};

const reviewTopics = [
  ['블랙프라이데이', /블프|블랙프라이데이|블랙페스타|blackfriday|blackfesta/i, '행사 전후 매출·ROAS, 예산 분리와 소재별 성과 차이'],
  ['자사몰 이슈', /자사몰.{0,5}(이슈|장애|중단|복구)|광고중단/, '중단 기간과 재개 후 실적 영향'],
  ['메타 통합 캠페인', /4,?400만|통합캠페인/, '예산 투입 목적, 중단 사유와 잔액'],
  ['미드시즌오프', /미드시즌오프|midseasonoff/i, '할인율 변경과 구매 전환'],
  ['전사 프로모션', /전사프로모션/, '소재별 유입과 매출'],
  ['신학기 책가방', /신학기|책가방/, '게재 일정과 소재별 전환'],
  ['크리스마스', /크리스마스|christmas/i, '기획전 기간과 매출'],
  ['시크릿 이벤트', /시크릿/, '운영 기간과 조기 종료 영향'],
  ['스톤마스터', /스톤마스터|stonemaster/i, '소재 교체 전후 효율'],
  ['터프쉴드', /터프쉴드|toughshield/i, '제품별 집행과 전환'],
  ['다이아퓨즈', /다이아퓨즈|diafuse/i, '전환 효율과 예산 조정'],
  ['히마', /히마|hima/i, '세트별 매출 및 예산 소진'],
  ['AI Max', /aimax/i, '적용 전후 검색 성과'],
];
const normalizeReview = text => text.replace(/\s+/g,'');
const displayMemo = text => text.trimEnd().replace(/(?<!\.)\.$/, '');

function reviewSignals(rows) {
  // Use execution evidence, independently of client requests and report drafts.
  const signals = new Set();
  for (const row of rows) {
    if (row.stage === '요청') continue;
    const text = row.subject + ' ' + row.memo;
    if (/ROAS|CTR|CPC|CVR|CPA|매출.{0,6}\d|전환.{0,6}\d/i.test(text) && /\d+(?:\.\d+)?\s*(?:%|원|만원|건|배)/.test(text)) signals.add('성과 수치');
    if (/재배분|예산.{0,6}(분리|이관|증액|감액|조정)|잔여 예산/.test(text)) signals.add('예산 변경');
    if (/중단|재개|복구|조기 종료|OFF/i.test(text)) signals.add('운영 변경');
    if (/게재|투입|라이브|집행 시작|세팅|운영 시작/.test(text)) signals.add('집행');
  }
  return [...signals];
}

function renderReview() {
  const results = get('#review-results');
  const rows = items.filter(row => month && inBrand(row) && row.date.startsWith(month));
  if (mediaReview.open) loadPerformance();
  results.replaceChildren();
  const topics = [...reviewTopics];
  for (const row of rows) {
    if (reviewTopics.some(([, re]) => re.test(normalizeReview(row.subject + ' ' + row.memo)))) continue;
    if (!reviewSignals([row]).length || !/프로모션|기획전|페스타|특별세일|캠페인|이벤트|예산|중단|재개|장애/.test(row.subject + ' ' + row.memo)) continue;
    const key = titleOf(row);
    if (!key || topics.some(([name]) => name === key)) continue;
    const token = normalizeReview(key.split(' · ').pop()).slice(0,8);
    topics.push([key, {test: text => text.includes(token)}, '집행 전후 성과와 후속 조치 확인']);
  }
  for (const [name, pattern, hint] of topics) {
    const related = rows.filter(row => pattern.test(normalizeReview(row.subject + ' ' + row.memo)));
    if (!related.length) continue;
    const detail = append(results, 'details', '');
    const signals = reviewSignals(related);
    const line = append(detail, 'summary', '');
    append(line, 'b', signals.slice(0,2).join(' · ') || '업무 기록');
    append(line, 'strong', name + ' · ' + related.length + '건');
    append(line, 'span', hint);
    for (const row of related.slice().sort((a,b) => a.date.localeCompare(b.date))) {
      append(detail, 'p', row.date.slice(5) + ' · ' + brandOf(row) + ' · ' + titleOf(row) + '\n' + displayMemo(row.memo));
    }
  }
  if (!results.childElementCount) append(results, 'p', '이번 달에 점검할 업무가 없습니다');
}

const mediaReview = get('#work-media-review');
let performanceKey = '';
let performanceTime = 0;
let performanceRequest = 0;
const output = get('#review-performance');
const formatChange = value => value.toLocaleString('ko-KR',{maximumFractionDigits:2});
async function loadPerformance(force = false) {
  const selected = month;
  if (!selected || !mediaReview.open) return;
  const key = selected + brand;
  if (!force && key === performanceKey && Date.now() - performanceTime < 300000) return;
  performanceKey = key;
  performanceTime = Date.now();
  const id = ++performanceRequest;
  output.textContent = '매체 성과 조회 중…';
  try {
    const params = new URLSearchParams({month:selected,brand:brand === '통합' ? 'all' : brand});
    const response = await fetch('/api/performance-review?' + params);
    if (!response.ok) throw new Error();
    const data = await response.json();
    if (id !== performanceRequest) return;
    output.replaceChildren();
    if (data.skipped.length) append(output,'p','일부 원본 시트가 누락되어 결과가 불완전할 수 있습니다');
    const brands = brand === '통합' ? ['BY','BK'] : [brand];
    const unavailable = brands.filter(key => !data.coverage[0]?.eligible.includes(key));
    if (unavailable.length) append(output,'p',unavailable.join('·') + ' 월간 비교 데이터 부족');
    if (data.end < data.start) return;
    const rows = data.media;
    if (!rows.length) append(output,'p','비교 조건에 맞는 변동 없음');
    for (const row of rows) {
      const detail = append(output,'details','');
      const summary = append(detail,'summary','');
      const delta = n => (n > 0 ? '+' : '') + formatChange(n) + '%';
      const main = row.changes[0];
      append(summary,'b',main.label + ' ' + delta(main.delta));
      append(summary,'strong',row.name);
      append(detail,'p',row.a + ' ~ ' + row.b + ' → ' + row.c + ' ~ ' + row.d);
      for (const metric of row.changes) {
        append(detail,'p',metric.label + '　' + formatChange(metric.before) + metric.unit + ' → ' +
          formatChange(metric.after) + metric.unit + ' (' + delta(metric.delta) + ')');
      }
    }
    append(output,'p',data.start + ' ~ ' + data.end + ' · 전월 및 직전 7일 대비 변동률 30% 이상 · 비교 구간별 광고비 10만원 이상');
  } catch {
    if (id === performanceRequest) output.textContent = '매체 성과를 불러오지 못했습니다. 접었다 펼치면 다시 시도합니다';
  }
}

mediaReview.ontoggle = () => {
  if (mediaReview.open) loadPerformance(true);
};
