const launcher = document.querySelector('#campaign-chat-launcher');
const chat = document.querySelector('#campaign-chat');
const log = document.querySelector('#campaign-chat-log');
const form = document.querySelector('#campaign-chat-form');
const input = document.querySelector('#campaign-chat-question');
const submit = document.querySelector('#campaign-chat-submit');
const amount = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 });
const signedAmount = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2, signDisplay: 'exceptZero' });
const percentage = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
const labels = { revenue: '매체 매출', gaRevenue: 'GA 매출' };
const snapshotMetrics = {
  cost: ['광고비', '원'], clicks: ['클릭', '건'], purchases: ['구매', '건'],
  revenue: ['매체 매출', '원'], roas: ['매체 ROAS', '%'],
};

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function scrollToLatest() {
  log.scrollTop = log.scrollHeight;
}

function renderTable(rows) {
  const table = element('table');
  const headings = table.createTHead().insertRow();
  for (const title of ['매체', '이전', '이후', '증감액', '증감률']) {
    const th = element('th', title);
    th.scope = 'col';
    headings.append(th);
  }
  const body = table.createTBody();
  for (const row of rows) {
    const cells = body.insertRow();
    const media = element('th', row.media);
    media.scope = 'row';
    cells.append(media);
    const values = [amount.format(row.previous), amount.format(row.current), signedAmount.format(row.change),
      row.percent === null ? '–' : percentage.format(row.percent) + '%'];
    for (const [index, value] of values.entries()) {
      const cell = cells.insertCell();
      cell.textContent = value;
      if (index >= 2 && row.change !== 0) cell.className = row.change < 0 ? 'campaign-chat-decrease' : 'campaign-chat-increase';
    }
  }
  const wrap = element('div', '', 'campaign-chat-table');
  wrap.tabIndex = 0;
  wrap.append(table);
  return wrap;
}

function snapshotLabel(metric, basis) {
  const [label] = snapshotMetrics[metric];
  return basis === 'ga' && ['purchases', 'revenue', 'roas'].includes(metric) ? `GA ${label.replace('매체 ', '')}` : label;
}

function snapshotValue(metric, value) {
  return value === null ? '–' : amount.format(value) + snapshotMetrics[metric][1];
}

function renderSnapshotMediaTable(scope, rows) {
  const table = element('table');
  table.setAttribute('aria-label', '매체별 성과');
  const headers = table.createTHead().insertRow();
  for (const label of ['매체', ...scope.metrics.map(metric => snapshotLabel(metric, scope.basis))]) {
    const cell = element('th', label);
    cell.scope = 'col';
    headers.append(cell);
  }
  const body = table.createTBody();
  for (const { media, results } of rows) {
    const row = body.insertRow();
    const label = element('th', media);
    label.scope = 'row';
    row.append(label);
    for (const { metric, value } of results) row.insertCell().textContent = snapshotValue(metric, value);
  }
  const wrap = element('div', '', 'campaign-chat-table campaign-chat-snapshot-table');
  wrap.tabIndex = 0;
  wrap.append(table);
  return wrap;
}

function renderAnswer(message, data) {
  if (data.clarification) {
    message.textContent = data.clarification;
    return;
  }
  if (data.type === 'snapshot') {
    const { scope, results } = data;
    const media = scope.media === 'all' ? '전체 매체' : scope.media;
    const dates = scope.start === scope.end ? scope.start : scope.start + ' ~ ' + scope.end;
    message.replaceChildren(element('strong', media + ' · ' + dates), element('p', data.source, 'campaign-chat-period'));
    if (data.empty) {
      message.append(element('p', '해당 기간과 매체에서 집계된 데이터를 찾지 못했어요. 날짜와 시트 적재 여부를 확인해 주세요.'));
    } else {
      const values = element('ul', '', 'campaign-chat-results');
      for (const { metric, value } of results) {
        const item = element('li');
        item.append(element('span', snapshotLabel(metric, scope.basis)), element('strong', snapshotValue(metric, value)));
        values.append(item);
      }
      message.append(values);
      if (data.mediaRows?.length) message.append(renderSnapshotMediaTable(scope, data.mediaRows));
    }
    if (data.skippedTabs?.length) message.append(element('p', '열 구성이 맞지 않아 집계에서 제외된 탭이 있어요. ' + data.skippedTabs.join(', '), 'campaign-chat-period'));
    return;
  }
  const { scope, results } = data;
  const campaign = scope.campaign === 'all' ? '전체 캠페인' : scope.campaign;
  const period = dates => dates.start + ' ~ ' + dates.end;
  const comparison = scope.direction === 'decrease' ? '감소한 매체'
    : scope.direction === 'increase' ? '증가한 매체' : '매체별 증감';
  message.replaceChildren(
    element('strong', campaign + ' · ' + comparison),
    element('p', period(scope.previous) + ' → ' + period(scope.current), 'campaign-chat-period'),
    element('p', '단위 · 원, %', 'campaign-chat-period'),
  );
  for (const result of results) {
    const section = element('section', '', 'campaign-chat-result');
    const title = result.rows.length ? labels[result.metric] + ' · ' + result.rows.length + '개 매체' : labels[result.metric];
    section.append(element('h3', title));
    section.append(result.rows.length ? renderTable(result.rows) : element('p', '조건에 맞는 매체가 없어요.'));
    if (result.missing) section.append(element('p', '한쪽 기간에 매출값이 없는 매체 ' + result.missing + '개는 비교에서 제외했어요.', 'campaign-chat-period'));
    message.append(section);
  }
}

launcher.addEventListener('click', () => {
  if (chat.open) {
    chat.close();
    return;
  }
  chat.show();
  launcher.setAttribute('aria-expanded', 'true');
  input.focus({ preventScroll: true });
});
document.querySelector('#campaign-chat-close').addEventListener('click', () => chat.close());
chat.addEventListener('close', () => {
  launcher.setAttribute('aria-expanded', 'false');
  launcher.focus({ preventScroll: true });
});
chat.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    event.preventDefault();
    chat.close();
  }
});
input.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    if (!submit.disabled) form.requestSubmit();
  }
});
document.querySelectorAll('[data-campaign-chat-example]').forEach(example => example.addEventListener('click', () => {
  input.value = example.textContent.trim();
  input.focus();
}));
form.addEventListener('submit', async event => {
  event.preventDefault();
  const question = input.value.trim();
  if (!question || submit.disabled) return;
  const selectedCampaign = document.querySelector('#campaign-report').hidden ? null : document.querySelector('#campaign-select').value;
  const answer = element('div', '성과를 조회하는 중이에요…', 'campaign-chat-message');
  answer.setAttribute('aria-busy', 'true');
  log.append(element('p', question, 'campaign-chat-message campaign-chat-user'), answer);
  input.value = '';
  submit.disabled = true;
  scrollToLatest();
  try {
    const response = await fetch('/api/campaign-question', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ question, selectedCampaign }),
    });
    const result = await response.json();
    if (response.ok) renderAnswer(answer, result);
    else answer.textContent = result.error;
  } catch {
    answer.textContent = '질문에 답하지 못했어요. 잠시 후 다시 시도해 주세요.';
  } finally {
    answer.setAttribute('aria-busy', 'false');
    submit.disabled = false;
    scrollToLatest();
  }
});
