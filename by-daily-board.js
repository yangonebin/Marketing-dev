const board = document.querySelector('#by-daily-board');
const tabs = document.querySelector('#by-board-tabs');
const notes = document.querySelector('#by-board-notes');
const posts = document.querySelector('#by-board-posts');
const pagination = document.querySelector('#by-board-pagination');
const notesPanel = document.querySelector('#by-board-notes-panel');
const notesToggle = document.querySelector('#by-board-toggle-notes');
const noteButton = document.querySelector('#by-board-edit-notes');
const addButton = document.querySelector('#by-board-add');
const status = document.querySelector('#by-board-status');
const editor = document.querySelector('#by-board-editor');
const form = document.querySelector('#by-board-form');
const titleLabel = document.querySelector('#by-board-title-label');
const content = document.querySelector('#by-board-content');
const editorStatus = document.querySelector('#by-board-editor-status');
const cancelButton = document.querySelector('#by-board-cancel');
const saveButton = document.querySelector('#by-board-save');
const postTemplate = document.querySelector('#by-board-post');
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
let boardPage = 1;
let selectDashboardScope;
let editorContext;
let busy = false;
let beginLoading;
const reportWindows = new Map();

async function requestReport(method, { brand, date, scope, page, id, body }) {
  const params = new URLSearchParams({ date, ...scope });
  if (page) params.set('page', page);
  if (id) params.set('id', id);
  const options = body ? {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : { method };
  const response = await fetch(`/api/${brand.toLowerCase()}-daily-reports?${params}`, options);
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error ?? '게시판 요청을 완료하지 못했습니다.');
  if (result.scope?.business !== scope.business || result.scope?.campaign !== scope.campaign || (page && !result.pagination)) {
    throw new Error('게시판을 불러오려면 Launcher 미리보기를 다시 실행해 주세요.');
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
  if (!activeScope || scopeKey(activeScope) !== key) boardPage = 1;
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

function renderPagination(focusPage) {
  pagination.replaceChildren();
  pagination.hidden = !report?.pagination.total;
  if (pagination.hidden) return;
  const { page, pageCount, total } = report.pagination;
  const summary = document.createElement('span');
  summary.textContent = `${page} / ${pageCount} 페이지 · 총 ${total}개`;
  pagination.append(summary);

  const addPageButton = (text, label, target, disabled = false) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.setAttribute('aria-label', label);
    button.disabled = disabled;
    button.addEventListener('click', () => {
      if (target === page) return;
      boardPage = target;
      loadReport('', { focusPage: true, keepNotes: true });
    });
    pagination.append(button);
    return button;
  };
  addPageButton('‹', '이전 페이지', page - 1, page === 1);
  const firstPage = Math.floor((page - 1) / 5) * 5 + 1;
  for (let number = firstPage; number <= Math.min(firstPage + 4, pageCount); number += 1) {
    const button = addPageButton(String(number), `${number} 페이지`, number);
    if (number === page) {
      button.setAttribute('aria-current', 'page');
      if (focusPage) button.focus();
    }
  }
  addPageButton('›', '다음 페이지', page + 1, page === pageCount);
}

function renderReport(successMessage = '', focusPage = false) {
  notesToggle.disabled = !report;
  noteButton.disabled = !report;
  addButton.disabled = !report;
  notes.textContent = report ? report.notes || '등록된 운영 특이사항이 없습니다.' : '';
  posts.replaceChildren();
  renderPagination(focusPage);
  if (!report) return;
  if (!report.posts.length) {
    status.textContent = successMessage || '작성된 데일리리포트가 없습니다.';
    return;
  }
  for (const post of report.posts) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    const classification = document.createElement('span');
    const title = document.createElement('strong');
    const date = document.createElement('time');
    button.type = 'button';
    classification.textContent = activeScope.business;
    title.textContent = post.title;
    date.dateTime = post.date;
    date.textContent = post.date.replaceAll('-', '.');
    button.append(classification, title, date);
    button.setAttribute('aria-describedby', 'by-board-add-hint');
    button.addEventListener('click', () => openReportWindow({ brand: boardBrand, date: post.date, scope: activeScope }, post));
    row.append(button);
    posts.append(row);
  }
}

async function loadReport(successMessage = '', { focusPage = false, keepNotes = false } = {}) {
  const id = ++loadId;
  report = undefined;
  if (!keepNotes) toggleNotes(false);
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
    const result = await requestReport('GET', { brand: boardBrand, date, scope, page: boardPage });
    if (id !== loadId) return;
    report = result;
    boardPage = report.pagination.page;
    status.textContent = successMessage;
    renderReport(successMessage, focusPage);
  } catch (error) {
    if (id === loadId) status.textContent = error.message;
  } finally {
    finishLoading();
  }
}

function openNotesEditor() {
  if (busy) return;
  editorContext = { brand: boardBrand, date: reportDate, scope: activeScope };
  document.querySelector('#by-board-editor-heading').textContent = `운영 특이사항 편집 · ${editorContext.date}`;
  document.querySelector('#by-board-editor-scope').textContent = scopeLabel(activeScope);
  titleLabel.hidden = true;
  content.value = report.notes;
  content.placeholder = '오늘의 운영 변경 사항과 확인할 내용을 적어 주세요.';
  editorStatus.textContent = '';
  editor.showModal();
  content.focus();
}

function openReportWindow(context, post) {
  for (const [key, opened] of reportWindows) {
    if (opened.closed) reportWindows.delete(key);
  }
  const key = post?.id ?? 'new';
  const existing = reportWindows.get(key);
  if (existing) {
    existing.focus();
    return;
  }
  const popup = window.open('', '_blank', 'popup,width=800,height=720,resizable,scrollbars');
  if (!popup) {
    status.textContent = '새 창을 열지 못했습니다. 이 사이트의 팝업을 허용한 뒤 다시 시도해 주세요.';
    return;
  }
  reportWindows.set(key, popup);
  const page = popup.document;
  page.documentElement.lang = 'ko';
  const viewport = page.createElement('meta');
  viewport.name = 'viewport';
  viewport.content = 'width=device-width, initial-scale=1';
  const stylesheet = page.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = new URL('./styles.css', import.meta.url).href;
  page.head.append(viewport, stylesheet);

  if (post) {
    page.title = post.title;
    const view = page.importNode(postTemplate.content, true);
    view.querySelector('#by-board-post-title').textContent = post.title;
    view.querySelector('#by-board-post-meta').textContent = `${context.brand} · ${scopeLabel(context.scope)} · ${context.date}`;
    view.querySelector('#by-board-post-body').textContent = post.content;
    view.querySelector('#by-board-post-close').addEventListener('click', () => popup.close());
    view.querySelector('#by-board-post-edit').addEventListener('click', () => renderReportEditor(popup, context, post));
    page.body.replaceChildren(view);
  } else {
    renderReportEditor(popup, context);
  }
}

function renderReportEditor(popup, context, post) {
  const page = popup.document;
  page.title = post ? '데일리리포트 편집' : '데일리리포트 작성';
  const panel = page.createElement('section');
  panel.className = 'daily-board-editor daily-board-compose';
  panel.setAttribute('aria-labelledby', 'by-board-editor-heading');
  const composeForm = page.importNode(form, true);
  panel.append(composeForm);
  page.body.replaceChildren(panel);
  const field = selector => composeForm.querySelector(selector);
  const date = field('#by-board-editor-date');
  const composeTitle = field('#by-board-title');
  const composeContent = field('#by-board-content');
  const composeStatus = field('#by-board-editor-status');
  const save = field('#by-board-save');
  const cancel = field('#by-board-cancel');
  const remove = field('#by-board-delete');

  field('#by-board-editor-heading').textContent = page.title;
  field('#by-board-editor-scope').textContent = `${context.brand} · ${scopeLabel(context.scope)}`;
  field('#by-board-editor-date-label').hidden = false;
  field('#by-board-title-label').hidden = false;
  remove.hidden = !post;
  date.disabled = false;
  date.value = context.date;
  composeTitle.required = composeContent.required = true;
  composeTitle.value = post?.title ?? '';
  composeContent.value = post?.content ?? '';
  composeStatus.textContent = '';
  composeContent.placeholder = '캠페인 진척률, 목표 대비 성과, 운영 변경 사항을 적어 주세요.';
  cancel.disabled = save.disabled = false;
  cancel.addEventListener('click', () => popup.close());
  async function persist(method) {
    if (save.disabled) return;
    const deleting = method === 'DELETE';
    const postDate = deleting ? context.date : date.value;
    const body = deleting ? undefined : { title: composeTitle.value, content: composeContent.value };
    if (method === 'PUT' && postDate !== context.date) body.newDate = postDate;
    date.disabled = save.disabled = cancel.disabled = remove.disabled = true;
    composeStatus.textContent = deleting ? '삭제 중…' : '저장 중…';
    try {
      await requestReport(method, { ...context, date: post ? context.date : postDate, id: post?.id, body });
      popup.close();
      if (boardBrand === context.brand && activeScope && scopeKey(activeScope) === scopeKey(context.scope)) {
        const message = deleting ? '게시글을 삭제했습니다.'
          : body.newDate ? `${postDate} 게시판으로 게시글을 이동했습니다.`
            : postDate === reportDate ? '저장했습니다.' : `${postDate} 게시글로 저장했습니다.`;
        loadReport(message, { keepNotes: true });
      }
    } catch (error) {
      composeStatus.textContent = error.message;
      date.disabled = save.disabled = cancel.disabled = remove.disabled = false;
    }
  }
  composeForm.addEventListener('submit', event => {
    event.preventDefault();
    persist(post ? 'PUT' : 'POST');
  });
  remove.addEventListener('click', () => {
    if (popup.confirm('이 데일리리포트를 삭제할까요?')) persist('DELETE');
  });
  composeTitle.focus();
}

async function saveNotes() {
  if (busy) return;
  const context = editorContext;
  const date = context.date;
  const body = { content: content.value };
  busy = true;
  saveButton.disabled = cancelButton.disabled = true;
  editorStatus.textContent = '';
  try {
    await requestReport('PUT', { ...context, body });
    if (boardBrand === context.brand && activeScope && scopeKey(context.scope) === scopeKey(activeScope)) {
      if (date === reportDate) {
        loadReport('저장했습니다.', { keepNotes: true });
      }
    }
    editor.close();
  } catch (error) {
    editorStatus.textContent = error.message;
  } finally {
    busy = false;
    saveButton.disabled = cancelButton.disabled = false;
  }
}

export function showDailyBoard(brand, date, scope, { onScopeChange, beginLoading: startLoading }) {
  beginLoading = startLoading;
  selectDashboardScope = onScopeChange;
  const wasHidden = board.hidden;
  const changedBrand = boardBrand !== brand;
  if (changedBrand) {
    if (editor.open) editor.close();
    boardPage = 1;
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
noteButton.addEventListener('click', openNotesEditor);
addButton.addEventListener('click', () => openReportWindow({ brand: boardBrand, date: reportDate, scope: activeScope }));
form.addEventListener('submit', event => {
  event.preventDefault();
  saveNotes();
});
cancelButton.addEventListener('click', () => editor.close());
editor.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
