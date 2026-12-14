const board = document.querySelector('#by-daily-board');
const tabs = document.querySelector('#by-board-tabs');
const notes = document.querySelector('#by-board-notes');
const posts = document.querySelector('#by-board-posts');
const notesPanel = document.querySelector('#by-board-notes-panel');
const notesToggle = document.querySelector('#by-board-toggle-notes');
const noteButton = document.querySelector('#by-board-edit-notes');
const addButton = document.querySelector('#by-board-add');
const status = document.querySelector('#by-board-status');
const editor = document.querySelector('#by-board-editor');
const editorDate = document.querySelector('#by-board-editor-date');
const editorDateLabel = document.querySelector('#by-board-editor-date-label');
const form = document.querySelector('#by-board-form');
const titleLabel = document.querySelector('#by-board-title-label');
const title = document.querySelector('#by-board-title');
const content = document.querySelector('#by-board-content');
const editorStatus = document.querySelector('#by-board-editor-status');
const deleteButton = document.querySelector('#by-board-delete');
const cancelButton = document.querySelector('#by-board-cancel');
const saveButton = document.querySelector('#by-board-save');
const postDialog = document.querySelector('#by-board-post');
const scopeStorageKey = brand => `${brand.toLowerCase()}-daily-report-tabs`;
const scopeKey = ({ business, campaign }) => JSON.stringify([business, campaign]);
const scopeLabel = ({ business, campaign }) => `${business} · ${campaign === 'all' ? '전체 캠페인' : campaign}`;
function loadTabs(brand) {
  const savedScopes = new Map();
  try {
    const saved = JSON.parse(localStorage.getItem(scopeStorageKey(brand)) ?? '[]');
    for (const scope of saved) {
      if (['PERF', 'MKT'].includes(scope?.business) && typeof scope.campaign === 'string') {
        savedScopes.set(scopeKey(scope), scope);
      }
    }
  } catch {}
  return savedScopes;
}

let boardBrand;
let scopes;
let report;
let loadId = 0;
let activeScope;
let dashboardScope;
let reportDate;
let selectDashboardScope;
let viewingPost;
let editingPost;
let editingNotes;
let editorContext;
let busy = false;
let beginLoading;

async function requestReport(method, { brand, date, scope, id, body }) {
  const params = new URLSearchParams({ date, ...scope });
  if (id) params.set('id', id);
  const options = body ? {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : { method };
  const response = await fetch(`/api/${brand.toLowerCase()}-daily-reports?${params}`, options);
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error ?? '게시판 요청을 완료하지 못했습니다.');
  if (result.scope?.business !== scope.business || result.scope?.campaign !== scope.campaign) {
    throw new Error('사업부·캠페인별 게시판을 사용하려면 Launcher 미리보기를 다시 실행해 주세요.');
  }
  return result;
}

function toggleNotes(open) {
  if (open && activeScope) {
    document.querySelector('#by-board-notes-heading').textContent = scopeLabel(activeScope);
  }
  notesPanel.hidden = !open;
  notesToggle.setAttribute('aria-expanded', String(open));
}

function saveTabs() {
  try { localStorage.setItem(scopeStorageKey(boardBrand), JSON.stringify([...scopes.values()])); } catch {}
}

function renderTabs(focusKey) {
  const currentKey = activeScope && scopeKey(activeScope);
  const tabButtons = new Map();
  const groups = [...scopes].map(([tabKey, tabScope]) => {
    const group = document.createElement('div');
    group.className = 'daily-board-tab';
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = scopeLabel(tabScope);
    button.setAttribute('aria-pressed', String(tabKey === currentKey));
    button.addEventListener('click', () => {
      if (!selectTab(tabScope)) status.textContent = '현재 리포트에서 선택할 수 없는 캠페인입니다.';
    });
    tabButtons.set(tabKey, button);
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'daily-board-tab-close';
    close.textContent = '×';
    close.setAttribute('aria-label', scopeLabel(tabScope) + ' 탭 닫기');
    close.addEventListener('click', () => closeScope(tabKey));
    group.append(button, close);
    return group;
  });
  tabs.replaceChildren(...groups);
  let reopen;
  if (dashboardScope && !scopes.has(scopeKey(dashboardScope))) {
    reopen = document.createElement('button');
    reopen.type = 'button';
    reopen.textContent = '현재 필터 탭 열기';
    reopen.addEventListener('click', () => selectTab(dashboardScope));
    tabs.append(reopen);
  }
  if (focusKey !== undefined) (tabButtons.get(focusKey) ?? reopen)?.focus();
}

function activateScope(scope, focus = false) {
  const key = scopeKey(scope);
  if (!scopes.has(key)) {
    scopes.set(key, scope);
    saveTabs();
  }
  activeScope = scope;
  renderTabs(focus ? key : undefined);
  loadReport();
}

function selectTab(scope) {
  if (!selectDashboardScope(scope)) return false;
  dashboardScope = scope;
  activateScope(scope, true);
  return true;
}

function closeScope(key) {
  const keys = [...scopes.keys()];
  const index = keys.indexOf(key);
  const nextKey = keys[index + 1] ?? keys[index - 1];
  scopes.delete(key);
  saveTabs();
  if (activeScope && key === scopeKey(activeScope)) {
    if (nextKey && selectTab(scopes.get(nextKey))) return;
    activeScope = undefined;
    loadReport();
  }
  renderTabs(nextKey ?? null);
}

function viewPost(post) {
  viewingPost = post;
  document.querySelector('#by-board-post-title').textContent = post.title;
  document.querySelector('#by-board-post-meta').textContent = `${scopeLabel(activeScope)} · ${reportDate}`;
  document.querySelector('#by-board-post-body').textContent = post.content;
  postDialog.showModal();
}

function renderReport() {
  notesToggle.disabled = !report;
  noteButton.disabled = !report;
  addButton.disabled = !report;
  notes.textContent = report ? report.notes || '등록된 운영 특이사항이 없습니다.' : '';
  posts.replaceChildren();
  if (!report) return;
  if (!report.posts.length) {
    status.textContent = '작성된 데일리리포트가 없습니다.';
    return;
  }
  for (const post of [...report.posts].reverse()) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    const classification = document.createElement('span');
    const title = document.createElement('strong');
    const date = document.createElement('time');
    button.type = 'button';
    classification.textContent = activeScope.business;
    title.textContent = post.title;
    date.dateTime = reportDate;
    date.textContent = reportDate.replaceAll('-', '.');
    button.append(classification, title, date);
    button.addEventListener('click', () => viewPost(post));
    row.append(button);
    posts.append(row);
  }
  if (report.posts.length >= report.limit) status.textContent = '이 날짜와 탭에 데일리리포트 4개를 작성했습니다.';
}

async function loadReport() {
  const id = ++loadId;
  report = undefined;
  toggleNotes(false);
  renderReport();
  if (!activeScope) {
    status.textContent = '열린 게시판 탭이 없습니다.';
    return;
  }
  const date = reportDate;
  const scope = activeScope;
  status.textContent = '게시글 로딩 중…';
  const finishLoading = beginLoading();
  try {
    const result = await requestReport('GET', { brand: boardBrand, date, scope });
    if (id !== loadId) return;
    report = result;
    status.textContent = '';
    renderReport();
  } catch (error) {
    if (id === loadId) status.textContent = error.message;
  } finally {
    finishLoading();
  }
}

function openEditor(post, isNotes = false) {
  if (busy) return;
  editingPost = post;
  editingNotes = isNotes;
  editorContext = { brand: boardBrand, date: reportDate, scope: activeScope };
  const creatingPost = !isNotes && !post;
  editorDateLabel.hidden = !creatingPost;
  editorDate.disabled = !creatingPost;
  editorDate.value = editorContext.date;
  document.querySelector('#by-board-editor-heading').textContent =
    creatingPost ? '데일리리포트 작성' : `${isNotes ? '운영 특이사항 편집' : '데일리리포트 편집'} · ${editorContext.date}`;
  document.querySelector('#by-board-editor-scope').textContent = scopeLabel(activeScope);
  titleLabel.hidden = isNotes;
  title.required = !isNotes;
  title.value = post?.title ?? '';
  content.required = !isNotes;
  content.value = isNotes ? report.notes : post?.content ?? '';
  content.placeholder = isNotes ? '오늘의 운영 변경 사항과 확인할 내용을 적어 주세요.'
    : '캠페인 진척률, 목표 대비 성과, 운영 변경 사항을 적어 주세요.';
  deleteButton.hidden = !post;
  editorStatus.textContent = '';
  editor.showModal();
  (isNotes ? content : title).focus();
}

async function saveReport(method) {
  if (busy) return;
  const context = editorContext;
  const id = editingPost?.id;
  const date = method === 'POST' ? editorDate.value : context.date;
  const body = method === 'DELETE' ? undefined : { title: title.value, content: content.value };
  busy = true;
  saveButton.disabled = cancelButton.disabled = deleteButton.disabled = true;
  editorStatus.textContent = '';
  try {
    const result = await requestReport(method, { ...context, date, id, body });
    if (boardBrand === context.brand && activeScope && scopeKey(context.scope) === scopeKey(activeScope)) {
      if (date === reportDate) {
        ++loadId;
        report = result;
        status.textContent = method === 'DELETE' ? '게시글을 삭제했습니다.' : '저장했습니다.';
        renderReport();
      } else if (method === 'POST') {
        status.textContent = `${date} 게시글로 저장했습니다.`;
      }
    }
    editor.close();
  } catch (error) {
    editorStatus.textContent = error.message;
  } finally {
    busy = false;
    saveButton.disabled = cancelButton.disabled = deleteButton.disabled = false;
  }
}

export function showDailyBoard(brand, date, scope, { onScopeChange, beginLoading: startLoading }) {
  beginLoading = startLoading;
  selectDashboardScope = onScopeChange;
  const wasHidden = board.hidden;
  const changedBrand = boardBrand !== brand;
  if (changedBrand) {
    if (postDialog.open) postDialog.close();
    if (editor.open) editor.close();
    boardBrand = brand;
    scopes = loadTabs(brand);
    board.setAttribute('aria-label', `${brand} 데일리리포트 게시판`);
  }
  const changedFilter = changedBrand || !dashboardScope || scopeKey(dashboardScope) !== scopeKey(scope);
  const changedDate = reportDate !== date;
  reportDate = date;
  dashboardScope = scope;
  board.hidden = false;
  if (changedFilter) {
    activateScope(scope);
  } else if (wasHidden || changedDate) {
    renderTabs();
    loadReport();
  }
}

notesToggle.addEventListener('click', () => toggleNotes(notesPanel.hidden));
noteButton.addEventListener('click', () => openEditor(undefined, true));
addButton.addEventListener('click', () => openEditor());
document.querySelector('#by-board-post-close').addEventListener('click', () => postDialog.close());
document.querySelector('#by-board-post-edit').addEventListener('click', () => {
  postDialog.close();
  openEditor(viewingPost);
});
form.addEventListener('submit', event => {
  event.preventDefault();
  saveReport(editingNotes || editingPost ? 'PUT' : 'POST');
});
deleteButton.addEventListener('click', () => {
  if (window.confirm('이 데일리리포트를 삭제할까요?')) saveReport('DELETE');
});
cancelButton.addEventListener('click', () => editor.close());
editor.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
