import { loadHistory } from './work-history.js';
import { gaCampaignNames } from './ga-campaign.js';
import { getMetricPeriodChange } from './metrics.js';
import { getAvailableBusinesses, getAvailableMedia } from './campaign-filters.js';
import { getCalendarMonth, getCalendarProgress, getComparisonDateRange, getOperationDate, getSelectedCampaignPeriod } from './date-ranges.js';

const datasets = {
  30: [
    { business: 'MKT', channel: 'Google Ads', color: '#ff5578', impressions: 482000, views: 226000, clicks: 14520, cost: 18400000, conversions: 612, revenue: 53700000 },
    { business: 'MKT', channel: 'Meta', color: '#48d9ff', impressions: 391000, views: 148000, clicks: 11230, cost: 13900000, conversions: 487, revenue: 39600000 },
    { business: 'PERF', channel: 'Naver', color: '#a898ff', impressions: 276000, views: 0, clicks: 9380, cost: 12100000, conversions: 429, revenue: 35800000 },
  ],
  7: [
    { business: 'MKT', channel: 'Google Ads', color: '#ff5578', impressions: 121000, views: 68500, clicks: 3810, cost: 4720000, conversions: 163, revenue: 14100000 },
    { business: 'MKT', channel: 'Meta', color: '#48d9ff', impressions: 98000, views: 34500, clicks: 2860, cost: 3510000, conversions: 128, revenue: 10500000 },
    { business: 'PERF', channel: 'Naver', color: '#a898ff', impressions: 69000, views: 0, clicks: 2410, cost: 3060000, conversions: 110, revenue: 9200000 },
  ],
};

const trends = {
  30: { labels: ['8/01', '8/06', '8/11', '8/16', '8/21', '8/26', '8/30'], revenue: [13.8, 17.2, 15.9, 20.4, 18.8, 23.6, 26.1], cost: [6.1, 6.5, 6.2, 7.1, 6.8, 7.5, 7.8] },
  7: { labels: ['월', '화', '수', '목', '금', '토', '일'], revenue: [3.6, 4.2, 4.8, 4.3, 5.7, 6.9, 8.3], cost: [1.4, 1.6, 1.5, 1.7, 1.9, 2.1, 2.0] },
};

const won = new Intl.NumberFormat('ko-KR', { style: 'currency', currency: 'KRW', maximumFractionDigits: 0 });
const compactWon = new Intl.NumberFormat('ko-KR', { notation: 'compact', maximumFractionDigits: 1 });
const number = new Intl.NumberFormat('ko-KR');
const targetRoas = 300;
let activeChannel = 'all';
let activeOverviewBusiness = 'all';
let overviewMetricRequestId = 0;
let activeMediaProductBusiness = 'all';
let activeMediaProductMedia = 'all';
let mediaProductRequestId = 0;
let gaReportRequestId = 0;
let selectedGaTrendMetrics = ['sessions', 'revenue'];
let creativeLabelHistory = [];
let currentCampaignCreatives = [];
const reportLoading = document.querySelector('#dashboard-loading');
const reportLoadingLabel = document.querySelector('#dashboard-loading-label');
const reportProgress = document.querySelector('#dashboard-loading-progress');
const reportProgressValue = document.querySelector('#dashboard-loading-count');
const reportLoads = new Map();
let reportElapsedTimer;

function updateReportLoading() {
  clearInterval(reportElapsedTimer);
  const loads = reportLoads.get(window.location.hash);
  reportLoading.hidden = !loads?.size;
  if (!loads?.size) return;
  let completed = 0;
  let total = 0;
  for (const stage of loads.values()) {
    completed += stage.completed;
    total += stage.requests;
  }
  reportLoadingLabel.textContent = completed < total ? '데이터 불러오는 중…' : '화면 구성 중…';
  const showCount = total > 1 && completed < total;
  reportProgress.hidden = !showCount;
  if (!showCount) {
    const startedAt = loads.values().next().value.startedAt;
    const showElapsed = () => {
      const seconds = Math.floor((performance.now() - startedAt) / 1000);
      reportProgressValue.textContent = seconds ? `${seconds}초 경과` : '';
    };
    showElapsed();
    reportElapsedTimer = setInterval(showElapsed, 1000);
    return;
  }
  reportProgress.max = total;
  reportProgress.value = completed;
  reportProgressValue.textContent = `${completed}/${total} 완료`;
}

function beginReportLoad(operation, requests = 1) {
  const route = window.location.hash;
  const loads = reportLoads.get(route) ?? new Map();
  const stage = { completed: 0, requests, finished: false, startedAt: performance.now() };
  loads.set(operation, stage);
  reportLoads.set(route, loads);
  updateReportLoading();
  const finish = () => {
    if (loads.get(operation) !== stage || stage.finished) return;
    stage.finished = true;
    stage.completed = stage.requests;
    if ([...loads.values()].every(item => item.finished)) reportLoads.delete(route);
    updateReportLoading();
  };
  finish.track = promise => promise.finally(() => {
    if (loads.get(operation) === stage && !stage.finished) {
      stage.completed += 1;
      updateReportLoading();
    }
  });
  return finish;
}

async function fetchReportData(path, fallbackError) {
  const response = await fetch(path, { headers: { Accept: 'application/json' } });
  const data = await readJsonResponse(response);
  if (!response.ok) throw new Error(data.error || fallbackError);
  return data;
}

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const readJsonResponse = async response => {
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) return response.json();
  const message = [404, 405].includes(response.status)
    ? '새 데이터 API를 적용하려면 Launcher 미리보기를 다시 실행해주세요.'
    : `데이터 응답 형식이 올바르지 않습니다. (${response.status})`;
  return { error: message };
};
const campaignKpiDefinitions = [
  { key: 'impressions', label: '노출수' }, { key: 'clicks', label: '클릭수' }, { key: 'views', label: '조회수' },
  { key: 'cost', label: '비용' }, { key: 'conversions', label: '구매(GA)' }, { key: 'revenue', label: '매출액(GA)' },
  { key: 'cpm', label: 'CPM' }, { key: 'ctr', label: 'CTR' }, { key: 'cpv', label: 'CPV' },
  { key: 'purchaseRate', label: '구매전환율(GA)' }, { key: 'cpo', label: 'CPO' }, { key: 'roas', label: 'ROAS' },
];
const testKpiDefinitions = [
  ...['cost', 'impressions', 'clicks', 'views'].map(key => campaignKpiDefinitions.find(definition => definition.key === key)),
  { key: 'mediaRevenue', label: '매출액(매체)' },
  { key: 'revenue', label: '매출액(GA)' },
  campaignKpiDefinitions.find(definition => definition.key === 'cpm'),
  { key: 'cpc', label: 'CPC' },
  campaignKpiDefinitions.find(definition => definition.key === 'cpv'),
  { key: 'mediaRoas', label: 'ROAS(매체)' },
  { key: 'roas', label: 'ROAS(GA)' },
];
const campaignKpiGroups = [
  { key: 'media', title: '매체 데이터', metrics: [
    ['cost', '광고비'], ['impressions', '노출'], ['clicks', '클릭'], ['views', '조회'],
    ['cpm', 'CPM'], ['cpc', 'CPC'], ['cpv', 'CPV'], ['ctr', 'CTR'], ['vtr', 'VTR'],
  ] },
  { key: 'purchases', title: '구매 데이터', metrics: [
    ['purchases', '구매(매체)'], ['mediaRevenue', '매출(매체)'], ['cvr', 'CVR(매체)'], ['mediaRoas', 'ROAS(매체)'],
  ] },
  { key: 'ga', title: 'GA 전환 데이터', metrics: [
    ['conversions', '구매(GA)'], ['revenue', '매출(GA)'], ['roas', 'ROAS(GA)'],
  ] },
].map(group => ({ ...group, metrics: group.metrics.map(([key, label]) => ({ key, label })) }));
const summaryKpiDefinitions = campaignKpiGroups.flatMap(group => group.metrics);
const reportKpiDefinitions = () => isTestReport() ? testKpiDefinitions : summaryKpiDefinitions;
function testKpiComparison(key, actual, target) {
  if (!Number.isFinite(actual) || !Number.isFinite(target) || target <= 0) return '';
  const unitCost = ['cpm', 'cpc', 'cpv'].includes(key);
  const roas = ['mediaRoas', 'roas'].includes(key);
  const difference = actual - target;
  const change = unitCost || roas ? difference : difference / target * 100;
  const digits = unitCost || roas ? 0 : 1;
  const magnitude = Number(Math.abs(change).toFixed(digits));
  const sign = magnitude === 0 ? '' : change > 0 ? '+' : '−';
  const value = number.format(magnitude) + (unitCost ? '원' : roas ? '%p' : '%');
  const favorable = ['cost', 'cpm', 'cpc', 'cpv'].includes(key) ? difference <= 0 : difference >= 0;
  const targetLabel = formatTrendValue(key, target);
  return `<small title="선택 사업부·매체의 미디어믹스 전체 목표 ${targetLabel}" class="${favorable ? 'positive' : 'negative'}"><b>${sign}${value}</b> KPI 대비</small>`;
}
const lowerCampaignMetricIsBetter = key => ['cost', 'cpm', 'cpc', 'cpv', 'cpo'].includes(key);
const renderCampaignYoyChange = (key, currentValue, baseline) => {
  if (!Number.isFinite(currentValue) || !Number.isFinite(baseline) || baseline <= 0) return '';
  const change = (currentValue / baseline - 1) * 100;
  const favorable = lowerCampaignMetricIsBetter(key) ? change <= 0 : change >= 0;
  return '<small title="선택 기간·필터 실적과 YoY 데이터 시트의 캠페인 전체 기준값 비교" class="' + (favorable ? 'positive' : 'negative') + '"><b>' + (change > 0 ? '▲' : change < 0 ? '▼' : '') + ' ' + Math.abs(change).toFixed(1) + '%</b> YoY 대비</small>';
};
function renderCampaignPeriodChange(key, current, previous, dates) {
  const change = getMetricPeriodChange(key, current, previous);
  const title = `비교 기간 ${dates.start} ~ ${dates.end}`;
  if (!change) return `<small class="actual-data campaign-period-change" title="${title}">비교 기간 대비 –</small>`;
  const rounded = Math.round(Math.abs(change.value) * 10) / 10;
  const sign = rounded === 0 ? '' : change.value > 0 ? '+' : '−';
  const lowerIsBetter = lowerCampaignMetricIsBetter(key);
  const favorable = lowerIsBetter ? change.value < 0 : change.value > 0;
  const tone = rounded === 0 ? 'actual-data' : favorable ? 'positive' : 'negative';
  return `<small class="${tone} campaign-period-change" title="${title}"><b>${sign}${number.format(rounded)}${change.unit}</b> 비교 기간 대비</small>`;
}

function loadReportComparison(load, params, dates) {
  if (!dates) return Promise.resolve(null);
  const baseline = new URLSearchParams(params);
  baseline.set('start', dates.start);
  baseline.set('end', dates.end);
  return load(baseline).catch(() => null);
}

const trendColors = ['#48d9ff', '#ff8ca2', '#a99eff'];
const campaignTrendMetrics = ['cost', 'revenue'];
const testTrendMetrics = ['cost', 'revenue'];
const reportTrendMetrics = () => isTestReport() ? testTrendMetrics : campaignTrendMetrics;
let trendTimeUnit = 'daily';
let campaignMediaOptions = [];
let legacyCampaignMediaOptions = [];
let campaignFilterRows = [];
let campaignList = [];
let selectedCampaignMedia = new Set();
let campaignMetricRequestId = 0;
let campaignMediaTableRequestId = 0;
let campaignMixRequestId = 0;
let weeklyGaViewMode = 'combined';
let latestWeeklyGaRows = [];
let weeklyMediaUnit = 'all';
let mediaReportPeriodMode = null;
let appliedMediaPeriod;
let appliedCampaignComparison;
let latestWeeklyMediaRows = [];
let latestWeeklyMediaTotal = {};
let latestWeeklyMediaBusinessProgress = [];
let latestMediaDetailRows = [];
let latestMediaDailyRows = [];
let latestMediaCreativeRows = [];
const dailyBusinessReports = new Map();
let latestMediaHistoryRows = [];
let dialogCreativeRows = [];
let dialogCreativeHighlights = [];
let creativeSort = { key: 'cost', direction: 'desc' };

function makeTrendChart(period) {
  const { labels, revenue, cost } = trends[period];
  const width = 720;
  const height = 245;
  const padding = { x: 18, top: 20, bottom: 34 };
  const max = Math.max(...revenue) * 1.12;
  const point = (value, index) => ({
    x: padding.x + index * ((width - padding.x * 2) / (labels.length - 1)),
    y: padding.top + (height - padding.top - padding.bottom) * (1 - value / max),
  });
  const path = values => values.map((value, index) => `${index ? 'L' : 'M'} ${point(value, index).x} ${point(value, index).y}`).join(' ');
  const revenuePath = path(revenue);
  const costPath = path(cost);
  const areaPath = `${revenuePath} L ${point(revenue.at(-1), revenue.length - 1).x} ${height - padding.bottom} L ${padding.x} ${height - padding.bottom} Z`;

  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="기간별 매출과 광고비 추이">
    <defs><linearGradient id="area-red" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7c6cff" stop-opacity=".3"/><stop offset="1" stop-color="#48d9ff" stop-opacity="0"/></linearGradient></defs>
    ${[0, 1, 2, 3].map(i => `<line class="grid-line" x1="${padding.x}" y1="${padding.top + i * 52}" x2="${width - padding.x}" y2="${padding.top + i * 52}"/>`).join('')}
    <path class="area" d="${areaPath}"/><path class="cost-line" pathLength="1" d="${costPath}"/><path class="revenue-line" pathLength="1" d="${revenuePath}"/>
    ${revenue.map((value, index) => `<circle class="chart-point" cx="${point(value, index).x}" cy="${point(value, index).y}" r="4"/>`).join('')}
    ${labels.map((label, index) => `<rect class="chart-hit-area" x="${Math.max(0, point(0, index).x - 38)}" y="0" width="76" height="${height - padding.bottom}" tabindex="0" data-label="${label}" data-revenue="${revenue[index]}" data-cost="${cost[index]}" aria-label="${label}, 매출 ${revenue[index]}백만원, 광고비 ${cost[index]}백만원"/>`).join('')}
    ${labels.map((label, index) => `<text class="axis-label" x="${point(0, index).x}" y="${height - 8}" text-anchor="middle">${label}</text>`).join('')}
  </svg>`;
}

async function render() {
  const requestId = ++overviewMetricRequestId;
  const overview = document.querySelector('#overview');
  overview.innerHTML = '<p class="empty-state">실제 성과 데이터를 불러오는 중…</p>';
  const query = (start, end) => new URLSearchParams({ business: activeOverviewBusiness, start, end });
  const finishLoading = beginReportLoad('overview', 1);
  try {
    const currentData = await finishLoading.track(fetchReportData(`/api/overview-metrics?${query(startDate.value, endDate.value)}`, '현재 기간 데이터를 불러오지 못했습니다.'));
    if (requestId !== overviewMetricRequestId) return;
    const values = currentData.metrics;
    overview.innerHTML = campaignKpiDefinitions.map(({ key, label }) => `<article class="campaign-kpi ${label === 'ROAS' ? 'accent' : ''}"><span>${label}</span><strong>${formatTrendValue(key, values[key])}</strong></article>`).join('');
    renderMediaOverview(currentData.channels, values.cost);
    renderDailyTrend(currentData.trend);
  } catch (error) {
    if (requestId !== overviewMetricRequestId) return;
    overview.innerHTML = `<p class="empty-state">${escapeHtml(error.message)}</p>`;
    document.querySelector('#media-overview').innerHTML = '<p class="empty-state">실제 데이터를 불러오지 못했습니다.</p>';
    document.querySelector('#daily-trend').innerHTML = '<p class="empty-state">실제 데이터를 불러오지 못했습니다.</p>';
  } finally {
    finishLoading();
  }
}

function renderMediaOverview(rows, totalCost) {
  const colors = ['#48d9ff', '#7c6cff', '#ff7a93', '#62e2c2'];
  const parts = rows.map((row, index) => ({ ...row, color: colors[index % colors.length], share: totalCost ? row.cost / totalCost * 100 : 0 }));
  let offset = 0;
  const stops = parts.map(item => {
    const start = offset;
    offset += item.share;
    return `${item.color} ${start}% ${offset}%`;
  }).join(', ');
  document.querySelector('#media-overview').innerHTML = rows.length ? `
    <div class="donut" style="background:conic-gradient(${stops})"><div><small>광고비</small><strong>${number.format(totalCost)}</strong></div></div>
    <div class="media-list">${parts.map(item => `<div><span><i style="background:${item.color}"></i>${escapeHtml(item.channel)}</span><strong>${number.format(item.cost)} <em>${item.share.toFixed(1)}%</em></strong></div>`).join('')}</div>` : '<p class="empty-state">해당 매체 데이터가 없습니다.</p>';
}

function renderDailyTrend(rows) {
  const labels = rows.map(row => `${Number(row.date.slice(5, 7))}/${Number(row.date.slice(8, 10))}`);
  const costs = rows.map(row => row.cost);
  const revenues = rows.map(row => row.revenue);
  const width = 850, height = 250, left = 34, bottom = 34, top = 22;
  const maxCost = Math.max(...costs, 1) * 1.15;
  const maxRevenue = Math.max(...revenues, 1) * 1.2;
  if (!rows.length) {
    document.querySelector('#daily-trend').innerHTML = '<p class="empty-state">선택한 기간의 데이터가 없습니다.</p>';
    return;
  }
  const step = (width - left * 2) / rows.length;
  const line = revenues.map((value, index) => value == null ? '' : `${index && revenues[index - 1] != null ? 'L' : 'M'} ${left + step * index + step / 2} ${top + (height - top - bottom) * (1 - value / maxRevenue)}`).join(' ');
  document.querySelector('#daily-trend').innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="광고비 막대와 매출 선 그래프">
    ${[0,1,2,3].map(i => `<line class="daily-grid" x1="${left}" y1="${top + i * 55}" x2="${width-left}" y2="${top + i * 55}"/>`).join('')}
    ${costs.map((value, index) => `<rect class="daily-bar" x="${left + step * index + step * .2}" y="${top + (height-top-bottom)*(1-value/maxCost)}" width="${step*.6}" height="${(height-top-bottom)*value/maxCost}" rx="4"/>`).join('')}
    <path class="daily-line" d="${line}"/>
    ${revenues.map((value, index) => value == null ? '' : `<circle class="daily-point" cx="${left + step * index + step/2}" cy="${top+(height-top-bottom)*(1-value/maxRevenue)}" r="3"><title>${rows[index].date} · 매출 ${won.format(value)}</title></circle>`).join('')}
    ${labels.map((label,index) => `<text class="daily-label" x="${left+step*index+step/2}" y="${height-8}" text-anchor="middle">${label}</text>`).join('')}
  </svg>`;
}

const formatAnimatedValue = (value, format) => {
  if (format === 'number') return number.format(Math.round(value));
  if (format === 'currency') return number.format(Math.round(value));
  if (format === 'integer-percent') return `${Math.round(value)}%`;
  if (format === 'percent') return `${value.toFixed(1)}%`;
  return number.format(Math.round(value));
};

function animateCounter(element, duration = 1100) {
  const target = Number(element.dataset.target);
  const format = element.dataset.format;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    element.textContent = formatAnimatedValue(target, format);
    return;
  }
  const start = performance.now();
  const tick = now => {
    const progress = Math.min((now - start) / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    element.textContent = formatAnimatedValue(target * eased, format);
    if (progress < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function runEntranceAnimations() {
  document.querySelectorAll('[data-target]').forEach((element, index) => {
    window.setTimeout(() => animateCounter(element), 130 + index * 85);
  });
}

function renderCampaignReport() {
  const selectedTrendMetrics = reportTrendMetrics();
  const renderCard = ({ key, label }) => {
    const selected = selectedTrendMetrics.includes(key);
    return `<article class="campaign-kpi${selected ? ' selected' : ''}" role="button" tabindex="0" data-kpi-key="${key}" aria-pressed="${selected}"><span>${label}</span><strong>–</strong><div class="kpi-progress"></div></article>`;
  };
  document.querySelector('#campaign-kpis').innerHTML = isTestReport()
    ? testKpiDefinitions.map(renderCard).join('')
    : campaignKpiGroups.map(group => `<section class="campaign-kpi-group" data-kpi-group="${group.key}" aria-label="${group.title}"><h3>${group.title}</h3><div class="campaign-kpi-group-cards">${group.metrics.map(renderCard).join('')}</div></section>`).join('');
  renderCampaignTrend([]);

  document.querySelector('#campaign-table-body').innerHTML = '<tr><td colspan="12" class="empty-state">GA 데이터 불러오는 중…</td></tr>';
  loadCampaignMediaMetrics();
}

function renderCampaignSourceStatus(skippedTabs = []) {
  const text = skippedTabs.length
    ? `합계 제외 · ${skippedTabs.join(', ')} (원본 헤더 오류)`
    : 'Google Sheets 원본 데이터';
  document.querySelectorAll('.campaign-source-label').forEach(label => {
    label.textContent = text;
    label.classList.toggle('source-warning', skippedTabs.length > 0);
  });
}

async function loadCampaignMediaMetrics() {
  const campaign = document.querySelector('#campaign-select').value;
  const business = document.querySelector('#campaign-business').value;
  const requestId = ++campaignMetricRequestId;
  const definitions = reportKpiDefinitions();
  const compareDates = !isTestReport() && appliedCampaignComparison;
  const mediaKeys = definitions.map(({ key }) => key);
  mediaKeys.forEach(key => document.querySelector(`[data-kpi-key="${key}"]`)?.classList.add('loading'));
  const finishLoading = beginReportLoad('campaign-metrics', compareDates ? 2 : 1);
  try {
    const params = new URLSearchParams({ campaign, business, brand: campaignBrand(), media: [...selectedCampaignMedia].join(','), start: startDate.value, end: endDate.value });
    const endpoint = isTestReport() ? '/api/test-report-metrics' : '/api/campaign-media-metrics';
    const load = query => finishLoading.track(fetchReportData(`${endpoint}?${query}`, '매체 데이터를 불러오지 못했습니다.'));
    const [result, comparison] = await Promise.all([
      load(params), loadReportComparison(load, params, compareDates),
    ]);
    if (requestId !== campaignMetricRequestId) return;
    renderCampaignSourceStatus(result.skippedTabs);
    if (isTestReport() && !Object.hasOwn(result.metrics, 'mediaRevenue')) {
      try {
        await loadLegacyMediaRevenue(result, params);
      } catch (error) {
        console.warn('매체 매출액을 불러오지 못했습니다.', error.message);
      }
      if (requestId !== campaignMetricRequestId) return;
    }
    const kpiTarget = isTestReport()
      ? result.target ?? campaignTargetFromFilters(campaign, business)
      : null;
    definitions.forEach(definition => {
      const { key } = definition;
      const card = document.querySelector(`[data-kpi-key="${key}"]`);
      if (!card) return;
      card.classList.remove('loading', 'load-error');
      card.querySelector('strong').textContent = formatTrendValue(key, result.metrics[key]);
      card.querySelector('.kpi-progress').innerHTML = isTestReport()
        ? testKpiComparison(key, result.metrics[key], kpiTarget[key])
        : (compareDates ? renderCampaignPeriodChange(key, result.metrics[key], comparison?.metrics?.[key], compareDates) : '')
          + renderCampaignYoyChange(key, result.metrics[key], result.yoy?.metrics?.[key])
          + salesMonthlyGoal(campaign, key, result.target);
    });
    renderCampaignTrend(result.trend);
    latestWeeklyGaRows = result.weeklyGa;
    renderWeeklyGaTable(latestWeeklyGaRows);
  } catch (error) {
    if (requestId !== campaignMetricRequestId) return;
    mediaKeys.forEach(key => {
      const card = document.querySelector(`[data-kpi-key="${key}"]`);
      if (!card) return;
      card.classList.remove('loading');
      card.classList.add('load-error');
      card.querySelector('strong').textContent = '조회 실패';
      card.querySelector('.kpi-progress').innerHTML = `<small class="actual-data">${escapeHtml(error.message)}</small>`;
    });
    document.querySelector('#campaign-table-body').innerHTML = `<tr><td colspan="12" class="empty-state">${escapeHtml(error.message)}</td></tr>`;
  } finally {
    finishLoading();
  }
}

async function loadLegacyMediaRevenue(summary, params) {
  const campaign = new URLSearchParams({ campaign: params.get('campaign') });
  const response = await fetch(`/api/test-report-media-table?${campaign}`, { headers: { Accept: 'application/json' } });
  const result = await readJsonResponse(response);
  if (!response.ok) throw new Error(result.error || '매체 매출액을 불러오지 못했습니다.');

  const business = params.get('business');
  const media = new Set(params.get('media').split(','));
  const start = params.get('start');
  const end = params.get('end');
  const byDate = new Map();
  let total = null;
  for (const row of result.mediaDaily ?? []) {
    if ((business !== 'all' && row.business !== business) || !media.has(row.mediaAdType)
      || row.metricDate < start || row.metricDate > end || !Number.isFinite(row.revenue)) continue;
    byDate.set(row.metricDate, (byDate.get(row.metricDate) ?? 0) + row.revenue);
    total = (total ?? 0) + row.revenue;
  }
  summary.metrics.mediaRevenue = total;
  summary.metrics.mediaRoas = mediaRatio(total, summary.metrics.cost, 100);
  for (const row of summary.trend) {
    row.mediaRevenue = byDate.get(row.date) ?? null;
    row.mediaRoas = mediaRatio(row.mediaRevenue, row.cost, 100);
  }
}

const mediaColumns = [
  ['cost', '광고비'], ['impressions', '노출'], ['clicks', '클릭'], ['views', '조회'],
  ['cpm', 'CPM'], ['cpc', 'CPC'], ['cpv', 'CPV'], ['ctr', 'CTR', 2], ['vtr', 'VTR', 2],
];
const purchaseColumns = [
  ['purchases', '구매'], ['revenue', '매출'], ['cpo', 'CPO'], ['cvr', 'CVR', 2], ['roas', 'ROAS', 0],
];
const testPurchaseColumns = purchaseColumns.filter(([key]) => key !== 'cpo');
const gaConversionColumns = [
  ['gaPurchases', '구매'], ['gaRevenue', '매출'], ['gaRoas', 'ROAS', 0],
];
const mediaTotals = { cost: 0, impressions: 0, clicks: 0, views: 0, purchases: 0, revenue: 0, sessions: 0, gaPurchases: 0, gaRevenue: 0 };

function addMediaTotals(total, row) {
  for (const key of Object.keys(mediaTotals)) {
    if (row[key] == null) continue;
    total[key] = (total[key] ?? 0) + (Number(row[key]) || 0);
  }
  return total;
}

const blankMediaTotals = Object.fromEntries(Object.keys(mediaTotals).map(key => [key, null]));
const withGaPurchases = row => ({ ...row, purchases: row.gaPurchases, revenue: row.gaRevenue });
function salesMonthlyGoal(campaign, key, target) {
  if (campaign.toUpperCase() !== 'SALES' || campaignBrand() === 'BK') return '';
  // The conversion targets in the media mix are compared with GA, as in 02.
  if (['purchases', 'mediaRevenue', 'mediaRoas', 'cvr'].includes(key)) return '';
  const goal = target?.[key === 'conversions' ? 'purchases' : key];
  if (!(goal > 0)) return '';
  return `<small class="actual-data" title="조회 기간에 포함된 월의 미디어믹스 목표 합계">월 목표 ${formatTrendValue(key, goal)}</small>`;
}

function campaignTargetFromFilters(campaign, business) {
  const targets = campaignFilterRows.filter(row => row.target
    && (campaign === 'all' || row.campaign === campaign)
    && (business === 'all' || row.business === business)
    && selectedCampaignMedia.has(row.mediaAdType));
  const totals = targets.reduce((sum, row) => addMediaTotals(sum, row.target), { ...blankMediaTotals });
  const goal = withMediaRates(totals);
  return { ...goal, mediaRevenue: goal.revenue, mediaRoas: goal.roas };
}
const mediaRatio = (numerator, denominator, factor = 1) =>
  numerator == null || denominator == null ? null : denominator ? numerator / denominator * factor : 0;

function withMediaRates(row) {
  const { cost, impressions, clicks, views, purchases, revenue, gaPurchases, gaRevenue } = row;
  return {
    ...row, gaPurchases, gaRevenue,
    cpm: mediaRatio(cost, impressions, 1000),
    cpc: mediaRatio(cost, clicks),
    cpv: mediaRatio(cost, views),
    ctr: mediaRatio(clicks, impressions, 100),
    vtr: mediaRatio(views, impressions, 100),
    cpo: mediaRatio(cost, purchases),
    cvr: mediaRatio(purchases, clicks, 100),
    roas: mediaRatio(revenue, cost, 100),
    gaCpo: mediaRatio(cost, gaPurchases),
    gaCvr: mediaRatio(gaPurchases, clicks, 100),
    gaRoas: mediaRatio(gaRevenue, cost, 100),
  };
}

const formatMediaValue = (value, digits) => value == null ? '–' : digits === undefined
  ? number.format(Math.round(value ?? 0))
  : `${Number(value ?? 0).toFixed(digits)}%`;

function mediaMetricCells(columns, row) {
  return columns.map(([key, , digits]) => `<td${gaCellClass(key)}>${formatMediaValue(row[key], digits)}</td>`).join('');
}

function prependDailyTotal(body, cells) {
  body.insertAdjacentHTML('afterbegin', `<tr class="daily-period-total"><th scope="row">TOTAL</th>${cells}</tr>`);
}

async function loadCampaignMediaTable() {
  breakdownReady = false;
  renderMediaBreakdown();
  const { tables, singleBusiness, daily } = updateDailyPerformanceLayout();
  const tableBody = document.querySelector('#campaign-media-detail-body');
  const campaign = document.querySelector('#campaign-select').value;
  const requestId = ++campaignMediaTableRequestId;
  const testMode = isTestReport();
  const periodMode = testMode ? null : mediaReportPeriodMode;
  const splitConversions = isPrimaryReport();
  const business = testMode ? 'all' : document.querySelector('#campaign-business').value;
  const columnCount = testMode || splitConversions ? 21 : 18;
  const periodDescription = document.querySelector('#campaign-media-period-description');
  const goalKpi = document.querySelector('#goal-kpi-grid');
  const loadingRow = columns => `<tr><td colspan="${columns}" class="empty-state">로딩 중…</td></tr>`;
  const loadingBlock = '<p class="empty-state">로딩 중…</p>';
  periodDescription.textContent = '매체별 성과 로딩 중…';
  tableBody.innerHTML = loadingRow(columnCount);
  dailyBusinessReports.clear();
  for (const { unit, body, range, columnCount } of tables) {
    body.innerHTML = loadingRow(columnCount);
    range.textContent = `${unit} 로딩 중…`;
  }
  if (tables.length) renderDailyPeriodControls([], undefined, periodMode);
  document.querySelector('#business-progress-cards').innerHTML = loadingBlock;
  document.querySelector('#campaign-media-weekly-body').innerHTML = loadingRow(testMode ? 17 : splitConversions ? 18 : 8);
  document.querySelector('#campaign-media-daily-body').innerHTML = loadingRow(testMode ? 17 : splitConversions ? 18 : 15);
  document.querySelector('#campaign-media-daily-chart').innerHTML = loadingBlock;
  goalKpi.dataset.split = String(!testMode && business === 'all');
  goalKpi.innerHTML = loadingBlock;
  const requestGroups = 1 + (singleBusiness ? 0 : tables.length);
  const finishLoading = beginReportLoad('campaign-media', requestGroups);
  try {
    const params = testMode ? new URLSearchParams({ campaign }) : campaignFilterParams({ includePeriod: true });
    if (!testMode) {
      const range = periodMode === 'month' ? getCalendarMonth(appliedMediaPeriod?.start) : appliedMediaPeriod;
      if (range) {
        params.set('start', range.start);
        params.set('end', range.end);
      }
      if (periodMode === 'campaign') params.set('cumulative', '1');
    }
    if (splitConversions) params.set('splitConversions', '1');
    if (daily) params.set('daily', '1');
    const endpoint = testMode ? '/api/test-report-media-table' : '/api/campaign-media-table';
    const load = query => finishLoading.track(fetchReportData(`${endpoint}?${query}`, '매체 데이터를 불러오지 못했습니다.'));
    const unitRequests = singleBusiness ? [] : tables.map(({ unit }) => {
      const unitParams = new URLSearchParams(params);
      unitParams.set('business', unit);
      return load(unitParams).catch(error => ({ error: error.message }));
    });
    const [result, ...unitResults] = await Promise.all([load(params), ...unitRequests]);
    if (requestId !== campaignMediaTableRequestId) return;
    renderCampaignSourceStatus(result.skippedTabs);
    const goalRows = splitConversions ? result.rows.map(withGaPurchases) : result.rows;
    const kpiRows = !testMode && business === 'all' ? result.goalKpiRows ?? [] : result.rows;
    const dailyReports = singleBusiness ? [result] : unitResults;
    if (tables.length) renderDailyPeriodControls(tables.map(({ unit }, index) =>
      dailyReports[index].businessProgress?.find(row => row.business === unit)), result.endDate, periodMode);
    tables.forEach((table, index) => {
      const { unit, body, range, columnCount } = table;
      const report = dailyReports[index];
      const dates = report.startDate && report.endDate ? ` · ${report.startDate} ~ ${report.endDate}` : '';
      range.textContent = `${unit}${dates}`;
      if (report.error || !report.rows?.length) {
        const message = report.error || `선택한 기간과 조건의 ${unit} 미디어믹스 데이터가 없습니다.`;
        body.innerHTML = `<tr><td colspan="${columnCount}" class="empty-state">${escapeHtml(message)}</td></tr>`;
      } else {
        dailyBusinessReports.set(unit, report);
        renderDailyPerformance(report, table);
      }
    });
    if (!daily) renderBusinessProgress(result.businessProgress, goalRows, result.endDate, business, splitConversions, periodMode);
    if (testMode) {
      periodDescription.textContent = '매체별 운영 시작일부터 전일까지 누적';
    } else {
      const label = periodMode === 'campaign' ? '캠페인 누적' : periodMode === 'month' ? '조회 시작 월'
        : appliedMediaPeriod?.preset === 'campaign' ? '선택 캠페인' : '선택 기간';
      const range = result.startDate ? `${result.startDate} ~ ${result.endDate}` : `${result.endDate}까지`;
      periodDescription.textContent = `${label} · ${range}`;
      document.querySelector('#campaign-weekly-period').textContent = label;
      document.querySelector('#campaign-daily-description').textContent = `${label}의 일자별 성과`;
    }
    if (!daily) renderGoalKpiGaps(splitConversions ? kpiRows.map(withGaPurchases) : kpiRows, business);
    latestWeeklyMediaRows = result.weeklyMedia ?? [];
    latestWeeklyMediaTotal = result.weeklyTotal ?? {};
    latestWeeklyMediaBusinessProgress = result.businessProgress ?? [];
    latestMediaDetailRows = result.rows ?? [];
    latestMediaDailyRows = result.mediaDaily ?? [];
    latestMediaCreativeRows = result.mediaCreative ?? [];
    latestMediaHistoryRows = result.mediaHistory ?? [];
    if (!daily) renderWeeklyMediaTable();
    renderDailyMediaPerformance(result.dailyMedia ?? [], result.startDate);
    if (singleBusiness) return;
    if (!result.rows.length) {
      tableBody.innerHTML = `<tr><td colspan="${columnCount}" class="empty-state">선택한 캠페인의 미디어믹스 데이터가 없습니다.</td></tr>`;
      return;
    }
    const integer = value => formatMediaValue(value);
    const operationDate = value => {
      const match = String(value ?? '').match(/(\d{1,2})월\s*(\d{1,2})일/);
      return match ? `${Number(match[1])}/${Number(match[2])}` : String(value || '-');
    };
    const kpiClasses = { '도달': 'reach', '조회': 'view', '트래픽': 'traffic', '전환': 'conversion' };
    const achievementGap = (key, actual, target) => {
      if ((isTestReport() && key !== 'cost') || actual == null || !target) return '';
      const rate = actual / target * 100;
      const state = rate >= 100 ? 'progress-high' : 'progress-low';
      return `<small class="media-inline-gap ${state}">${rate.toFixed(0)}%</small>`;
    };
    const differenceGap = (key, actual, target) => {
      if ((isTestReport() && key === 'cvr') || actual == null || !target) return '';
      const gap = actual - target;
      const lowerIsBetter = ['cpm', 'cpc', 'cpv', 'cpo'].includes(key);
      const positive = lowerIsBetter ? gap <= 0 : gap >= 0;
      const state = Math.abs(gap) < .005 ? 'progress-neutral' : positive ? 'progress-high' : 'progress-low';
      const sign = gap > 0 ? '+' : gap < 0 ? '−' : '';
      const formatted = ['ctr', 'vtr', 'cvr', 'roas'].includes(key)
        ? `${sign}${Math.abs(gap).toFixed(key === 'roas' ? 0 : 2)}%p`
        : `${sign}${integer(Math.abs(gap))}`;
      return `<small class="media-inline-gap ${state}">${formatted}</small>`;
    };
    const metricCells = row => {
      const gap = (builder, key, targetKey = key) => row.impressions === 0 ? '' : builder(targetKey, row[key], row.target[targetKey]);
      const metricCell = ([key, , digits], targetGap) =>
        `<td${gaCellClass(key)}><div class="media-value-with-gap"><strong>${formatMediaValue(row[key], digits)}</strong>${targetGap}</div></td>`;
      const actual = mediaColumns.map((column, index) => {
        const key = column[0];
        const targetGap = key === 'views' ? '' : gap(index < 4 ? achievementGap : differenceGap, key);
        return metricCell(column, targetGap);
      }).join('');
      const purchases = testMode ? testPurchaseColumns : purchaseColumns;
      const mediaCells = purchases.map(column => {
        const key = column[0];
        const compare = ['purchases', 'revenue'].includes(key) ? achievementGap : differenceGap;
        return metricCell(column, splitConversions ? '' : gap(compare, key));
      }).join('');
      const gaGaps = { gaRoas: gap(differenceGap, 'gaRoas', 'roas'),
        gaPurchases: splitConversions ? gap(achievementGap, 'gaPurchases', 'purchases') : '',
        gaRevenue: splitConversions ? gap(achievementGap, 'gaRevenue', 'revenue') : '' };
      const gaCells = testMode || splitConversions ? gaConversionColumns.map(column => metricCell(column, gaGaps[column[0]])).join('') : '';
      return actual + mediaCells + gaCells;
    };
    const aggregateBusiness = business => {
      const businessRows = business ? result.rows.filter(row => row.business === business) : result.rows;
      const serverTotal = result.businessProgress?.find(item => item.business === business);
      const actual = (business ? serverTotal?.actual : result.weeklyTotal) ?? businessRows.reduce(addMediaTotals, { ...blankMediaTotals });
      const targetRows = business ? businessRows : (result.businessProgress ?? []);
      const target = serverTotal?.target ?? targetRows.map(row => row.target).reduce(addMediaTotals, { ...blankMediaTotals });
      return { business, ...withMediaRates(actual), target: withMediaRates(target) };
    };
    const businessCell = row => testMode ? `<td><span class="media-attribute-badge business-${escapeHtml(row.business.toLowerCase())}">${escapeHtml(row.business)}</span></td>` : '';
    const renderTotalRow = row => {
      const inactive = row.impressions === 0;
      return `<tr class="media-result-row media-total-row ${inactive ? 'media-inactive-row' : ''}" data-business="${row.business}" data-kpi="TOTAL">${businessCell(row)}<th scope="row" class="report-total-label" colspan="4">TOTAL</th>${metricCells(row)}</tr>`;
    };
    const totalUnits = testMode ? latestWeeklyMediaBusinessProgress.map(item => item.business) : [''];
    const totalRows = totalUnits.map(aggregateBusiness).map(renderTotalRow).join('');
    const detailRows = result.rows.map((row, index) => {
      const previous = result.rows[index - 1];
      const groupStart = !previous || previous.business !== row.business || previous.kpi !== row.kpi;
      const inactive = row.impressions === 0;
      const period = `${operationDate(row.operationStart)}–${operationDate(row.operationEnd)}`;
      return `<tr class="media-result-row media-drilldown-row ${groupStart ? 'attribute-group-start' : ''} ${inactive ? 'media-inactive-row' : ''}" data-business="${escapeHtml(row.business)}" data-kpi="${escapeHtml(row.kpi)}" data-media-ad-type="${escapeHtml(row.mediaAdType)}" tabindex="0" aria-label="${escapeHtml(row.media)} 일자별 상세 보기">${businessCell(row)}<td><span class="media-attribute-badge kpi-${kpiClasses[row.kpi] ?? 'other'}">${escapeHtml(row.kpi || '-')}</span></td><td>${escapeHtml(row.platform)}</td><td><strong>${escapeHtml(row.media)}</strong></td><td>${escapeHtml(period)}</td>${metricCells(row)}</tr>`;
    }).join('');
    breakdownReady = splitConversions && !daily;
    renderMediaBreakdown();
    tableBody.innerHTML = totalRows + detailRows;
  } catch (error) {
    if (requestId !== campaignMediaTableRequestId) return;
    periodDescription.textContent = '매체별 성과를 불러오지 못했습니다.';
    goalKpi.innerHTML = '<p class="empty-state">목표별 KPI를 불러오지 못했습니다.</p>';
    tableBody.innerHTML = `<tr><td colspan="${columnCount}" class="empty-state">${escapeHtml(error.message)}</td></tr>`;
    for (const { unit, body, range, columnCount } of tables) {
      range.textContent = `${unit} 실적을 불러오지 못했습니다.`;
      body.innerHTML = `<tr><td colspan="${columnCount}" class="empty-state">${escapeHtml(error.message)}</td></tr>`;
    }
    if (!daily) renderBusinessProgress([], [], undefined, business, splitConversions, periodMode);
    latestWeeklyMediaRows = [];
    latestWeeklyMediaTotal = {};
    if (!daily) renderWeeklyMediaTable();
    renderDailyMediaPerformance();
  } finally {
    finishLoading();
  }
}

const gaCellClass = key => key.startsWith('ga') ? ' class="ga-conversion-cell"' : '';
const achievementColumn = key => [`${key}Rate`, '달성률', 0, key];
const mktPurchaseColumns = [purchaseColumns[0], purchaseColumns[1], purchaseColumns[3], purchaseColumns[2], purchaseColumns[4]];
const mktGaColumns = [...gaConversionColumns.slice(0, 2), ['gaCvr', 'CVR', 2], ['gaCpo', 'CPO'], gaConversionColumns[2]];
const spendingGroup = ['Spending', 'media', [mediaColumns[0], achievementColumn('cost')]];
const impressionGroup = ['Impression', 'media', [mediaColumns[1], achievementColumn('impressions')]];
const clickGroup = ['Click', 'media', [mediaColumns[2], mediaColumns[7], achievementColumn('clicks')]];
const perfImpressions = ['impressions', '노출수'];
const perfClicks = ['clicks', '클릭수'];
const mktMetricGroups = [
  spendingGroup, impressionGroup, clickGroup,
  ['View', 'media', [mediaColumns[3], mediaColumns[8], achievementColumn('views')]],
  ['단가', 'media', mediaColumns.slice(4, 7)],
  ['Conversion (매체)', 'purchase', mktPurchaseColumns],
  ['Conversion (GA)', 'ga', mktGaColumns],
];
const perfMetricGroups = [
  spendingGroup,
  ['Conversion(매체)', 'purchase', [
    ['purchases', 'Order'], ['revenue', 'Revenue'], achievementColumn('revenue'),
    ...mktPurchaseColumns.slice(2), achievementColumn('roas'),
  ]],
  ['Conversion(GA)', 'ga', [['sessions', '세션'], ['gaPurchases', 'Order'], ['gaRevenue', 'Revenue'], ...mktGaColumns.slice(2)]],
  ['Impression', 'media', [perfImpressions, achievementColumn('impressions')]],
  ['Click', 'media', [perfClicks, mediaColumns[7], achievementColumn('clicks')]],
  ['ROI', 'media', mediaColumns.slice(4, 6)],
];
const dailyPerformanceFormats = {
  MKT: { attributes: ['매체', '광고 유형', '운영 기간'], targets: mediaColumns.slice(0, 4), groups: mktMetricGroups },
  PERF: {
    attributes: ['Media', 'Ad.slot', 'Period'],
    targets: [mediaColumns[0], perfImpressions, perfClicks, purchaseColumns[1], purchaseColumns[4]],
    groups: perfMetricGroups,
  },
};
const actualColumnCount = groups => groups.reduce((count, [, , columns]) => count + columns.length, 0);

function perfMediaGroup(row) {
  const name = `${row.mediaAdType} ${row.platform}`;
  return /\b(?:SA|BSA|SEARCH)\b|(?:네이버|구글)\s*(?:B?SA)|검색|파워링크/i.test(name) ? 'SA' : 'DA';
}

const perfAdSlots = { 'NV - SA': '파워링크', 'YT - SA': '검색 광고' };

function dailyOperationPeriod(row, endDate, perf) {
  const date = value => value?.match(/(\d{1,2})월\s*(\d{1,2})일/)?.slice(1).map(Number);
  const start = date(row.operationStart);
  const end = date(row.operationEnd);
  const label = [start, end].filter(Boolean).map(value => value.join('/')).join(' ~ ') || '–';
  if (!perf || !start || !end || !endDate) return label;
  const year = Number(endDate.slice(0, 4));
  const crossesYear = end[0] * 100 + end[1] < start[0] * 100 + start[1];
  const days = (Date.UTC(year + Number(crossesYear), end[0] - 1, end[1]) - Date.UTC(year, start[0] - 1, start[1])) / 86400000 + 1;
  return `${label} (${days}일)`;
}

function renderDailyPerformance(result, { unit, body, attributes, targets, groups }) {
  const table = body.closest('table');
  const perf = unit === 'PERF';
  table.tHead.innerHTML = `<tr>
    ${attributes.map(label => `<th scope="col" rowspan="3" class="mkt-attribute">${label}</th>`).join('')}
    <th colspan="${targets.length}" scope="colgroup" class="mkt-forecast">FCST (Media Mix)</th>
    <th colspan="${actualColumnCount(groups)}" scope="colgroup" class="mkt-actual">ACTUAL (Media)</th>
  </tr><tr>
    ${targets.map(([, label]) => `<th scope="col" rowspan="2" class="mkt-forecast">${label}</th>`).join('')}
    ${groups.map(([label, group, columns]) => `<th colspan="${columns.length}" scope="colgroup" class="mkt-${group}">${label}</th>`).join('')}
  </tr><tr>
    ${groups.map(([, group, columns]) => columns.map(([, label]) => `<th scope="col" class="mkt-${group}">${label}</th>`).join('')).join('')}
  </tr>`;

  const metrics = (actual, goal) => {
    const target = withMediaRates(goal);
    const forecast = targets.map(([key, , digits]) => `<td class="mkt-forecast">${formatMediaValue(target[key] || null, digits)}</td>`).join('');
    const row = withMediaRates(actual);
    row.gaCvr = mediaRatio(row.gaPurchases, row.clicks, 100);
    row.gaCpo = mediaRatio(row.cost, row.gaPurchases);
    const values = groups.map(([, group, columns]) => columns.map(([key, , digits, targetKey], index) => {
      const start = index === 0 ? ' mkt-group-start' : '';
      if (!targetKey) return `<td class="mkt-${group}${start}">${formatMediaValue(row[key], digits)}</td>`;
      const achievement = target[targetKey] && row[targetKey] != null ? row[targetKey] / target[targetKey] * 100 : null;
      if (achievement === null) return '<td class="mkt-achievement">–</td>';
      const width = Math.min(100, Math.max(0, achievement));
      return `<td class="mkt-achievement"><span class="daily-achievement" data-target-met="${achievement >= 100}" style="--daily-achievement:${width}%">${formatMediaValue(achievement, 0)}</span></td>`;
    }).join('')).join('');
    return forecast + values;
  };
  const sum = rows => rows.reduce(addMediaTotals, { ...blankMediaTotals });
  const subtotal = (label, actual, target, className) =>
    `<tr class="${className}"><th scope="row" class="report-total-label" colspan="${attributes.length}">${escapeHtml(label)}</th>${metrics(actual, target)}</tr>`;
  const renderPeriod = (result, month = '') => {
    const groupKey = perf ? perfMediaGroup : row => row.kpi;
    const groupedRows = new Map();
    {
      let index = 0;
      for (const row of result.rows) {
        const key = groupKey(row, index++);
        if (!groupedRows.has(key)) groupedRows.set(key, []);
        groupedRows.get(key).push(row);
      }
    }
    const groupOrder = perf ? ['SA', 'DA'].filter(group => groupedRows.has(group)) : [...groupedRows.keys()];
    const rows = groupOrder.flatMap(group => groupedRows.get(group)).map(row => {
      const period = dailyOperationPeriod(row, result.endDate, perf);
      return `<tr class="media-drilldown-row" data-month="${escapeHtml(month)}" data-kpi="${escapeHtml(row.kpi)}" data-media-ad-type="${escapeHtml(row.mediaAdType)}" tabindex="0" aria-label="${escapeHtml(row.media)} 일자별 상세 보기">
        <td>${escapeHtml(row.platform)}</td><th scope="row">${escapeHtml((perf && perfAdSlots[row.mediaAdType]) || row.media)}</th><td>${period}</td>
        ${metrics(row, row.target)}
      </tr>`;
    }).join('');
    const subtotals = groupOrder.map(group => {
      const items = groupedRows.get(group);
      const groupTotals = perf ? null : result.goalKpiRows?.find(row => row.business === unit && row.kpi === group);
      const label = `${group || '미분류'} TOTAL`;
      return subtotal(label, groupTotals ?? sum(items), groupTotals?.target ?? sum(items.map(row => row.target)),
        'mkt-kpi-total');
    }).join('');
    const overall = result.businessProgress?.find(row => row.business === unit);
    return rows + subtotals + subtotal(`${month || unit} TOTAL`, overall?.actual ?? result.weeklyTotal ?? sum(result.rows),
      overall?.target ?? sum(result.rows.map(row => row.target)), 'mkt-grand-total');
  };
  if (!result.months?.length) {
    body.innerHTML = renderPeriod(result);
    return;
  }
  const overall = result.businessProgress.find(row => row.business === unit);
  body.innerHTML = result.months.map(part => {
    const month = part.startDate.slice(0, 7);
    dailyBusinessReports.set(unit + month, part);
    const columns = attributes.length + targets.length + actualColumnCount(groups);
    return `<tr class="mkt-kpi-total"><th colspan="${columns}">${escapeHtml(part.startDate)} ~ ${escapeHtml(part.endDate)}</th></tr>`
      + renderPeriod(part, month);
  }).join('') + subtotal(`${unit} TOTAL`, result.weeklyTotal, overall?.target, 'mkt-grand-total');
}

function mediaGroupHeaders(attributeCount, purchaseCount) {
  return `<tr class="media-group-head">
    <th colspan="${attributeCount}" scope="colgroup" class="attribute-group"><span>01</span>속성</th>
    <th colspan="${mediaColumns.length}" scope="colgroup" class="media-metric-group"><span>02</span>매체 데이터</th>
    <th colspan="${purchaseCount}" scope="colgroup" class="purchase-group"><span>03</span>구매 데이터</th>
    <th colspan="${gaConversionColumns.length}" scope="colgroup" class="ga-conversion-group"><span>04</span>GA 전환 데이터</th>
  </tr>`;
}

function renderWeeklyMediaTable() {
  const body = document.querySelector('#campaign-media-weekly-body');
  const table = body.closest('table');
  const testMode = isTestReport();
  const grouped = testMode || isPrimaryReport();
  const purchases = testMode ? testPurchaseColumns : purchaseColumns;
  const sourceRows = testMode && weeklyMediaUnit !== 'all'
    ? latestWeeklyMediaRows.filter(row => row.business === weeklyMediaUnit)
    : latestWeeklyMediaRows;
  const columns = grouped ? [...mediaColumns, ...purchases, ...gaConversionColumns] : [
    ...mediaColumns.slice(0, 3), mediaColumns[7], ['purchases', '구매'], ['revenue', '매출'], purchaseColumns[4],
  ];
  const attributeCount = 1;
  const columnCount = attributeCount + columns.length;
  const groupHeaders = grouped ? mediaGroupHeaders(attributeCount, purchases.length) : '';
  table.tHead.innerHTML = groupHeaders + `<tr><th scope="col">주차</th>${columns.map(([key, label]) => `<th scope="col"${gaCellClass(key)}>${label}</th>`).join('')}</tr>`;
  const sum = rows => withMediaRates(rows.reduce(addMediaTotals, { ...blankMediaTotals }));
  const groups = new Map();
  sourceRows.forEach(row => {
    const key = row.weekStart;
    if (!groups.has(key)) groups.set(key, { weekStart: row.weekStart, rows: [] });
    groups.get(key).rows.push(row);
  });
  const displayRows = [...groups.values()].map(group => ({ ...group, ...sum(group.rows) })).sort((a, b) => b.weekStart.localeCompare(a.weekStart));
  const total = testMode && weeklyMediaUnit !== 'all' ? sum(sourceRows) : withMediaRates({ ...blankMediaTotals, ...latestWeeklyMediaTotal });
  const totalRows = `<tr class="media-weekly-total"><td><strong>TOTAL</strong></td>${columns.map(([key, , digits]) => `<td${gaCellClass(key)}>${formatMediaValue(total[key], digits)}</td>`).join('')}</tr>`;
  const delta = (current, previous) => {
    if (current == null) return '';
    if (previous === undefined || previous === null || previous === 0) return '<small class="ga-delta neutral">기준 주차</small>';
    const change = (current - previous) / previous * 100;
    return `<small class="ga-delta ${change >= 0 ? 'up' : 'down'}">${change >= 0 ? '▲' : '▼'} ${Math.abs(change).toFixed(1)}%</small>`;
  };
  const cell = (value, previous, formatted, key) => `<td${gaCellClass(key)}><div class="ga-cell"><strong>${formatted}</strong>${delta(value, previous)}</div></td>`;
  const weeklyRows = displayRows.map((row, rowIndex) => {
    const week = String(row.weekStart ?? '').slice(2);
    const previous = displayRows[rowIndex + 1];
    return `<tr><td><strong>${week} 주차</strong></td>${columns.map(([key, , digits]) => cell(row[key], previous?.[key], formatMediaValue(row[key], digits), key)).join('')}</tr>`;
  }).join('');
  body.innerHTML = totalRows + (weeklyRows || `<tr><td colspan="${columnCount}" class="empty-state">조회된 주차별 데이터가 없습니다.</td></tr>`);
}

let mediaPeriod = 'daily';
let mediaPeriodSource = [];
let mediaPeriodStart;
const mediaPeriodButtons = document.querySelectorAll('[data-media-period]');
mediaPeriodButtons.forEach(button => button.addEventListener('click', () => {
  mediaPeriod = button.dataset.mediaPeriod;
  renderDailyMediaPerformance(mediaPeriodSource, mediaPeriodStart);
}));

const breakdownBar = document.querySelector('#media-breakdown-controls');
const breakdownWrap = document.querySelector('#media-breakdown-wrap');
const overviewWrap = document.querySelector('#campaign-media-performance-wrap');
const breakdownUnits = { all: '전체', monthly: '월별', weekly: '주별', daily: '일별' };
let breakdownUnit = 'all';
let breakdownReady = false;
const collapsedMedia = new Set();

function mediaBreakdown(rows, unit) {
  const groups = new Map();
  const total = { ...blankMediaTotals };
  for (const row of rows) {
    const name = row.mediaAdType;
    if (!groups.has(name)) groups.set(name, { total: { ...blankMediaTotals }, periods: new Map() });
    const group = groups.get(name);
    const key = mediaPeriodKey(row.metricDate, unit);
    if (!group.periods.has(key)) group.periods.set(key, { ...blankMediaTotals });
    addMediaTotals(group.periods.get(key), row);
    addMediaTotals(group.total, row);
    addMediaTotals(total, row);
  }
  return { groups, total };
}

function renderMediaBreakdown() {
  const expanded = breakdownUnit !== 'all';
  breakdownBar.hidden = !breakdownReady;
  breakdownWrap.hidden = !breakdownReady || !expanded;
  if (!breakdownReady) return;
  overviewWrap.hidden = expanded;
  for (const button of breakdownBar.querySelectorAll('[data-breakdown-unit]')) {
    const active = button.dataset.breakdownUnit === breakdownUnit;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  }
  breakdownBar.querySelector('.breakdown-actions').hidden = !expanded;
  if (!expanded) return;
  const ga = [gaConversionColumns[0], gaConversionColumns[1], ['gaCpo', 'CPO'], ['gaCvr', 'CVR', 2], gaConversionColumns[2]];
  const columns = [...mediaColumns, ...purchaseColumns, ...ga];
  const cells = row => mediaMetricCells(columns, withMediaRates(row));
  const { groups, total } = mediaBreakdown(latestMediaDailyRows, breakdownUnit);
  const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  const label = key => {
    if (breakdownUnit === 'monthly') return key.replace('-', '년 ') + '월' + (today.startsWith(key) ? ' · 진행 중' : '');
    return breakdownUnit === 'weekly' ? key + ' 주' : key;
  };
  const headers = columns.map(([, title]) => '<th scope="col">' + title + '</th>').join('');
  const head = '<thead><tr class="media-group-head"><th colspan="2" class="attribute-group">선택 기간 실적</th>'
    + '<th colspan="9" class="media-metric-group">매체 데이터</th><th colspan="5" class="purchase-group">매체 구매</th>'
    + '<th colspan="5" class="ga-conversion-group">GA 구매</th></tr><tr><th>매체</th><th>기간</th>' + headers + '</tr></thead>';
  const parts = [];
  const seen = new Set();
  for (const detail of latestMediaDetailRows) {
    const name = detail.mediaAdType;
    const group = groups.get(name);
    if (!group || seen.has(name)) continue;
    seen.add(name);
    const open = !collapsedMedia.has(name);
    const title = escapeHtml(detail.platform && detail.platform !== detail.media ? detail.platform + ' · ' + detail.media : detail.media || name);
    const button = '<button type="button" data-toggle-media="' + escapeHtml(name) + '" aria-expanded="' + open + '">' + title + '</button>';
    const rows = open ? [...group.periods.keys()].sort().map(key =>
      '<tr class="media-result-row"><td>' + title + '</td><td>' + escapeHtml(label(key)) + '</td>' + cells(group.periods.get(key)) + '</tr>').join('') : '';
    parts.push('<tbody><tr class="media-result-row breakdown-sum"><td>' + button + '</td><td>합계</td>' + cells(group.total) + '</tr>' + rows + '</tbody>');
  }
  const summary = '<tbody><tr class="media-result-row media-total-row"><td>전체 매체</td><td>합계</td>' + cells(total) + '</tr></tbody>';
  breakdownWrap.innerHTML = parts.length ? '<table class="media-detail-table" aria-label="매체별 ' + breakdownUnits[breakdownUnit]
    + ' 실적">' + head + summary + parts.join('') + '</table>' : '<p class="empty-state">선택한 기간에 매체 실적이 없습니다.</p>';
}

breakdownBar.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.breakdownUnit) breakdownUnit = button.dataset.breakdownUnit;
  else {
    collapsedMedia.clear();
    if (button.dataset.fold === 'close') latestMediaDailyRows.forEach(row => collapsedMedia.add(row.mediaAdType));
  }
  renderMediaBreakdown();
});
breakdownWrap.addEventListener('click', event => {
  const button = event.target.closest('[data-toggle-media]');
  if (!button) return;
  const name = button.dataset.toggleMedia;
  if (collapsedMedia.has(name)) collapsedMedia.delete(name);
  else collapsedMedia.add(name);
  renderMediaBreakdown();
  [...breakdownWrap.querySelectorAll('button')].find(item => item.dataset.toggleMedia === name)?.focus({ preventScroll: true });
});

function mediaPeriodKey(date, unit) {
  if (unit === 'monthly') return date.slice(0, 7);
  if (unit === 'daily') return date;
  const monday = new Date(date);
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  return monday.toISOString().slice(0, 10);
}

function renderDailyMediaPerformance(sourceRows = [], campaignStartDate) {
  mediaPeriodSource = sourceRows;
  mediaPeriodStart = campaignStartDate;
  const label = { daily: '일자별', weekly: '주차별', monthly: '월별' }[mediaPeriod];
  mediaPeriodButtons.forEach(button => {
    const active = button.dataset.mediaPeriod === mediaPeriod;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  document.querySelector('#media-period-title').textContent = label + ' 매체 성과';
  const section = document.querySelector('#campaign-daily-section-number');
  section.textContent = section.textContent.split(' · ')[0] + ' · ' + mediaPeriod.toUpperCase() + ' MEDIA PERFORMANCE';
  const description = document.querySelector('#campaign-daily-description');
  description.textContent = description.textContent.replace(/(일자|주차|월)별 성과.*$/, label + ' 성과')
    + (mediaPeriod === 'weekly' ? ' · 월요일 시작' : '');
  document.querySelector('.media-daily-table thead tr:last-child th').textContent =
    mediaPeriod === 'weekly' ? '주 시작일' : label.slice(0, -1);
  const chart = document.querySelector('#campaign-media-daily-chart');
  chart.setAttribute('aria-label', label + ' 광고비와 매출 시계열 그래프');
  const body = document.querySelector('#campaign-media-daily-body');
  const dailyMap = new Map();
  sourceRows.forEach(row => {
    const metricDate = mediaPeriodKey(row.metricDate, mediaPeriod);
    if (!dailyMap.has(metricDate)) dailyMap.set(metricDate, { metricDate, ...blankMediaTotals });
    addMediaTotals(dailyMap.get(metricDate), row);
  });
  const rows = [...dailyMap.values()].map(withMediaRates).sort((a, b) => a.metricDate.localeCompare(b.metricDate));
  const { columns } = mediaDialogColumns();
  if (!rows.length) {
    chart.innerHTML = `<p class="empty-state">조회된 ${label} 그래프 데이터가 없습니다.</p>`;
    body.innerHTML = `<tr><td colspan="${1 + columns.length}" class="empty-state">조회된 ${label} 데이터가 없습니다.</td></tr>`;
    return;
  }
  let points = rows;
  if (isTestReport() && mediaPeriod === 'daily') {
    const firstReportedDay = Date.parse(rows[0].metricDate);
    const plannedStart = Date.parse(campaignStartDate);
    const start = plannedStart < firstReportedDay ? plannedStart : firstReportedDay;
    const end = Date.parse(rows.at(-1).metricDate);
    const dayMs = 86400000;
    points = Array.from({ length: (end - start) / dayMs + 1 }, (_, offset) => {
      const metricDate = new Date(start + offset * dayMs).toISOString().slice(0, 10);
      return dailyMap.get(metricDate) ?? { metricDate };
    });
  }
  if (isPrimaryReport()) points = rows.map(withGaPurchases);
  const width = 1080, height = 175, left = 38, right = 24, top = 16, bottom = 28;
  const plotHeight = height - top - bottom;
  const step = (width - left - right) / points.length;
  const maxCost = Math.max(...points.map(row => row.cost ?? 0), 1) * 1.12;
  const maxRevenue = Math.max(...points.map(row => row.revenue ?? 0), 1) * 1.12;
  const x = index => left + step * index + step / 2;
  const revenueY = value => top + plotHeight * (1 - value / maxRevenue);
  const revenuePath = points.map((row, index) => row.revenue == null ? '' : `${index && points[index - 1].revenue != null ? 'L' : 'M'} ${x(index)} ${revenueY(row.revenue)}`).join(' ');
  const labelInterval = Math.max(1, Math.ceil(points.length / 10));
  const axisLabel = date => mediaPeriod === 'monthly' ? date : `${Number(date.slice(5,7))}/${Number(date.slice(8,10))}`;
  chart.innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${points[0].metricDate} ~ ${points.at(-1).metricDate} 광고비와 매출 추이">${[0,1,2,3,4].map(index => `<line class="daily-grid" x1="${left}" y1="${top + plotHeight * index / 4}" x2="${width-right}" y2="${top + plotHeight * index / 4}"/>`).join('')}${points.map((row, index) => { if (row.cost == null) return ''; const barHeight = plotHeight * row.cost / maxCost; return `<rect class="daily-media-cost-bar" x="${left + step * index + step * .2}" y="${top + plotHeight - barHeight}" width="${step * .6}" height="${barHeight}" rx="3"/>`; }).join('')}<path class="daily-media-revenue-line" d="${revenuePath}"/>${points.map((row,index) => row.revenue == null ? '' : `<circle class="daily-media-revenue-point" cx="${x(index)}" cy="${revenueY(row.revenue)}" r="3"/>`).join('')}${points.map((row,index) => index % labelInterval === 0 || index === points.length - 1 ? `<text class="daily-label" x="${x(index)}" y="${height-8}" text-anchor="middle">${axisLabel(row.metricDate)}</text>` : '').join('')}</svg>`;
  body.innerHTML = rows.map(row => `<tr class="media-result-row"><td><strong>${row.metricDate.slice(2).replaceAll('-', '/')}</strong></td>${mediaMetricCells(columns, row)}</tr>`).join('');
  const total = withMediaRates(rows.reduce(addMediaTotals, { ...blankMediaTotals }));
  prependDailyTotal(body, mediaMetricCells(columns, total));
}

const creativeHighlightsByKpi = new Map([
  ['도달', ['cpm']],
  ['조회', ['cpv', 'vtr']],
  ['트래픽', ['cpc', 'ctr']],
  ['전환', ['roas']],
]);

function mediaDialogColumns() {
  const purchases = isTestReport() ? testPurchaseColumns : purchaseColumns;
  const grouped = isPrimaryReport() || isTestReport();
  return {
    columns: [...mediaColumns, ...purchases, ...(grouped ? gaConversionColumns : [])],
    groupHeaders: grouped ? mediaGroupHeaders(1, purchases.length) : '',
  };
}

function openMediaDetailDialog(mediaAdType, kpi, source) {
  const dialog = document.querySelector('#media-detail-dialog');
  const testMode = isTestReport();
  const matches = row => row.mediaAdType === mediaAdType && (testMode || row.kpi === kpi);
  const groupRows = (source ? source.rows : latestMediaDetailRows).filter(matches);
  const dailySource = (source ? source.mediaDaily ?? [] : latestMediaDailyRows).filter(matches);
  const creativeSource = (source ? source.mediaCreative ?? [] : latestMediaCreativeRows).filter(matches);
  const historyByDate = new Map();
  (source ? source.mediaHistory ?? [] : latestMediaHistoryRows).filter(row => row.mediaAdType === mediaAdType).forEach(row => {
    if (!historyByDate.has(row.date)) historyByDate.set(row.date, []);
    historyByDate.get(row.date).push(row.history);
  });
  if (!groupRows.length) return;
  const dailyMap = new Map();
  dailySource.forEach(row => {
    if (!dailyMap.has(row.metricDate)) dailyMap.set(row.metricDate, { metricDate: row.metricDate, ...blankMediaTotals });
    const daily = dailyMap.get(row.metricDate);
    addMediaTotals(daily, row);
  });
  const dailyRows = [...dailyMap.values()].map(withMediaRates).sort((a, b) => a.metricDate.localeCompare(b.metricDate));
  const first = groupRows[0];
  document.querySelector('#media-detail-dialog-title').textContent = `${first.platform} · ${first.media}`;
  document.querySelector('#media-detail-dialog-subtitle').textContent = `${mediaAdType} · ${testMode ? '전일까지 누적' : '선택 기간'} 및 일자별 실적`;
  const { columns, groupHeaders } = mediaDialogColumns();
  const columnCount = 1 + columns.length;
  const dailyBody = document.querySelector('#media-dialog-daily-body');
  dailyBody.closest('table').tHead.innerHTML = groupHeaders + `<tr><th scope="col">일자</th>${columns.map(([key, label]) => `<th scope="col"${gaCellClass(key)}>${label}</th>`).join('')}</tr>`;
  dailyBody.innerHTML = dailyRows.length ? dailyRows.map(row => {
    const histories = historyByDate.get(row.metricDate) ?? [];
    const historyRow = histories.length ? `<tr class="media-history-row"><td colspan="${columnCount}"><span>히스토리</span>${histories.map(history => `<p>${escapeHtml(history)}</p>`).join('')}</td></tr>` : '';
    return `<tr><td><strong>${row.metricDate.slice(2).replaceAll('-', '/')}</strong></td>${mediaMetricCells(columns, row)}</tr>${historyRow}`;
  }).join('') : `<tr><td colspan="${columnCount}" class="empty-state">해당 매체의 일자별 데이터가 없습니다.</td></tr>`;
  const dailyTotal = withMediaRates(dailyRows.reduce(addMediaTotals, { ...blankMediaTotals }));
  if (dailyRows.length) prependDailyTotal(dailyBody, mediaMetricCells(columns, dailyTotal));
  const creativeMap = new Map();
  creativeSource.forEach(row => {
    if (!creativeMap.has(row.adName)) creativeMap.set(row.adName, { adName: row.adName, ...blankMediaTotals });
    const creative = creativeMap.get(row.adName);
    addMediaTotals(creative, row);
  });
  const creativeRows = [...creativeMap.values()].map(withMediaRates);
  dialogCreativeRows = creativeRows;
  dialogCreativeHighlights = testMode ? (creativeHighlightsByKpi.get(kpi) ?? []) : ['cpv', 'ctr', isPrimaryReport() ? 'gaRoas' : 'roas'];
  creativeSort = { key: 'cost', direction: 'desc' };
  document.querySelector('#media-dialog-creative-table thead').innerHTML = groupHeaders + `<tr>${[['adName', '광고 이름'], ...columns].map(([key, label]) =>
    `<th scope="col" data-sort-key="${key}"${gaCellClass(key)}><button type="button">${label}</button></th>`).join('')}</tr>`;
  renderDialogCreativeTable();
  const totalKeys = [['cost', '광고비'], ['impressions', '노출'], ['clicks', '클릭'], ['views', '조회'], ['purchases', '구매'], ['revenue', '매출']];
  if (groupHeaders) totalKeys.push(['gaPurchases', 'GA 구매'], ['gaRevenue', 'GA 매출']);
  const sumRows = rows => rows.reduce((total, row) => {
    totalKeys.forEach(([key]) => { total[key] += Number(row[key]) || 0; });
    return total;
  }, Object.fromEntries(totalKeys.map(([key]) => [key, 0])));
  const cumulativeTotal = sumRows(groupRows);
  const compare = rows => {
    const total = sumRows(rows);
    return totalKeys.filter(([key]) => Math.round(total[key]) !== Math.round(cumulativeTotal[key])).map(([, label]) => label);
  };
  const dailyMismatch = compare(dailyRows);
  const creativeMismatch = compare(creativeRows);
  const totalCheck = document.querySelector('#media-detail-total-check');
  totalCheck.classList.toggle('mismatch', dailyMismatch.length > 0 || creativeMismatch.length > 0);
  totalCheck.textContent = `TOTAL 검증 · 누적↔일자 ${dailyMismatch.length ? `불일치(${dailyMismatch.join(', ')})` : '일치'} · 누적↔소재 ${creativeMismatch.length ? `불일치(${creativeMismatch.join(', ')})` : '일치'}`;
  dialog.showModal();
}

function renderDialogCreativeTable() {
  const { columns } = mediaDialogColumns();
  const highlighted = key => dialogCreativeHighlights.includes(key);
  const { key, direction } = creativeSort;
  const rows = dialogCreativeRows.toSorted((a, b) =>
    compareReportValues(a[key], b[key], direction) || reportSortText.compare(a.adName, b.adName));
  document.querySelectorAll('#media-dialog-creative-table th[data-sort-key]').forEach(header => {
    const active = header.dataset.sortKey === creativeSort.key;
    header.classList.toggle('metric-highlight', highlighted(header.dataset.sortKey));
    header.setAttribute('aria-sort', active ? (creativeSort.direction === 'asc' ? 'ascending' : 'descending') : 'none');
  });
  document.querySelector('#media-dialog-creative-body').innerHTML = rows.length ? rows.map(row => {
    const metrics = columns.map(([key, , digits]) => {
      const classes = [key.startsWith('ga') && 'ga-conversion-cell', highlighted(key) && 'metric-highlight'].filter(Boolean);
      return `<td class="${classes.join(' ')}">${formatMediaValue(row[key], digits)}</td>`;
    }).join('');
    return `<tr><td><strong>${escapeHtml(row.adName)}</strong></td>${metrics}</tr>`;
  }).join('') : `<tr><td colspan="${1 + columns.length}" class="empty-state">해당 매체의 광고소재 데이터가 없습니다.</td></tr>`;
}

function businessProgressMetrics(item, splitConversions) {
  const definitions = [
    ['cost', '광고비'], ['impressions', '노출'], ['clicks', '클릭'], ['views', '조회'], ['revenue', isTestReport() ? '매출(매체)' : '매출'],
  ];
  return definitions.map(([key, label]) => {
    const actual = splitConversions && key === 'revenue' ? item.actual.gaRevenue : item.actual[key];
    const target = item.target[key];
    const rate = splitConversions && key === 'revenue' ? mediaRatio(actual, target, 100) : item.rates[key];
    const width = Math.min(100, Math.max(0, rate ?? 0));
    return `<div title="실적 ${formatMediaValue(actual)} / 목표 ${formatMediaValue(target)}"><span>${label} <b>${formatMediaValue(isTestReport() ? rate : rate ?? 0, 0)}</b></span><i><em style="--progress:${width}%"></em></i></div>`;
  }).join('');
}

function businessProgressControls(item, asOf, periodMode) {
  const progress = getCalendarProgress(asOf, item?.overallStart, item?.overallEnd);
  return [
    ['campaign', '캠페인 진척률', progress.campaign, '조회 종료일까지의 캠페인 누적 실적'],
    ['month', '월 기준 진척률', progress.month, '조회 시작일이 속한 달 전체 실적'],
  ].map(([mode, label, value, description]) => {
    const text = `${label} ${value === null ? '–' : `${Math.round(value)}%`}`;
    return isTestReport() ? `<strong>${text}</strong>`
      : `<button type="button" data-progress-mode="${mode}" aria-pressed="${mode === periodMode}" title="${description}">${text}</button>`;
  }).join('');
}

function renderDailyPeriodControls(items, asOf, periodMode) {
  document.querySelector('#mkt-daily-period-controls').innerHTML = businessProgressControls(items.find(Boolean), asOf, periodMode);
}

function renderBusinessProgress(progress = [], rows = [], asOf, selectedBusiness = 'all', splitConversions, periodMode) {
  const container = document.querySelector('#business-progress-cards');
  const businesses = selectedBusiness !== 'all' ? [selectedBusiness] : ['MKT', 'PERF'];
  const fallback = businesses.map(business => {
    const businessRows = rows.filter(row => row.business === business);
    const actual = businessRows.reduce((sum, row) => ({ cost: sum.cost + row.cost, impressions: sum.impressions + row.impressions, clicks: sum.clicks + row.clicks, views: sum.views + row.views, revenue: sum.revenue + row.revenue }), { cost: 0, impressions: 0, clicks: 0, views: 0, revenue: 0 });
    const target = businessRows.reduce((sum, row) => ({ cost: sum.cost + row.target.cost, impressions: sum.impressions + row.target.impressions, clicks: sum.clicks + row.target.clicks, views: sum.views + row.target.views, revenue: sum.revenue + row.target.revenue }), { cost: 0, impressions: 0, clicks: 0, views: 0, revenue: 0 });
    return { business, actual, target, rates: Object.fromEntries(Object.keys(actual).map(key => [key, target[key] ? actual[key] / target[key] * 100 : 0])) };
  });
  const values = progress.length ? progress : fallback;
  container.innerHTML = values.map(item => {
    const color = item.business === 'MKT' ? '#48d9ff' : '#ff8ca2';
    const controls = businessProgressControls(item, asOf, periodMode);
    return `<article class="business-progress-card"><div class="business-card-head"><span><i style="background:${color}"></i>${escapeHtml(item.business)}</span><div class="business-calendar-progress">${controls}</div></div><div class="business-metrics">${businessProgressMetrics(item, splitConversions)}</div></article>`;
  }).join('');
}

function renderGoalKpiGaps(rows = [], business = 'all') {
  const container = document.querySelector('#goal-kpi-grid');
  const testMode = isTestReport();
  const split = !testMode && business === 'all';
  const units = split ? ['MKT', 'PERF'] : [business];
  container.dataset.split = String(split);
  container.innerHTML = units.map(unit => {
    const unitRows = split ? rows.filter(row => row.business === unit) : rows;
    return `<div class="goal-kpi-unit">${split ? `<h3>${unit}</h3>` : ''}<div class="goal-kpi-grid">${goalKpiCards(unitRows, unit, testMode)}</div></div>`;
  }).join('');
}

function goalKpiCards(rows, business, testMode) {
  const perfMode = business === 'PERF';
  const trafficMetric = testMode
    ? { metric: 'cpc', metricLabel: 'CPC', unit: 'currency' }
    : { metric: 'ctr', metricLabel: 'CTR', unit: 'percent' };
  const definitions = perfMode ? [
    { kpi: '조회', label: 'VIEW', metric: 'impressions', metricLabel: '노출', color: '#a99eff', unit: 'count' },
    { kpi: '트래픽', label: 'TRAFFIC', metric: 'clicks', metricLabel: '클릭', color: '#ff8ca2', unit: 'count' },
    { kpi: '전환', label: 'CONVERSION', metric: 'purchases', metricLabel: '구매(GA)', color: '#62e2c2', unit: 'count' },
    { kpi: '전환', label: 'CONVERSION', metric: 'revenue', metricLabel: '매출(GA)', color: '#62e2c2', unit: 'currency' },
  ] : [
    { kpi: '도달', label: 'REACH', metric: 'cpm', metricLabel: 'CPM', color: '#48d9ff', unit: 'currency' },
    { kpi: '조회', label: 'VIEW', metric: 'cpv', metricLabel: 'CPV', color: '#a99eff', unit: 'currency' },
    { kpi: '트래픽', label: 'TRAFFIC', color: '#ff8ca2', ...trafficMetric },
    { kpi: '전환', label: 'CONVERSION', metric: 'roas', metricLabel: 'ROAS', color: '#62e2c2', unit: 'percent' },
  ];
  const aggregate = goalRows => goalRows.reduce((sum, row) => {
    ['cost', 'impressions', 'clicks', 'views', 'revenue'].forEach(key => { sum.actual[key] += row[key]; sum.target[key] += row.target[key]; });
    return sum;
  }, { actual: { cost: 0, impressions: 0, clicks: 0, views: 0, revenue: 0 }, target: { cost: 0, impressions: 0, clicks: 0, views: 0, revenue: 0 } });
  const metricValue = (metric, values) => ({
    cpm: values.impressions ? values.cost / values.impressions * 1000 : 0,
    cpv: values.views ? values.cost / values.views : 0,
    ctr: values.impressions ? values.clicks / values.impressions * 100 : 0,
    roas: values.cost ? values.revenue / values.cost * 100 : 0,
  })[metric];
  const format = (value, definition, difference = false) => {
    if (value == null) return '–';
    if (definition.unit === 'percent') return `${value.toFixed(definition.metric === 'roas' ? 0 : 2)}${difference ? '%p' : '%'}`;
    return number.format(Math.round(value)) + (definition.unit === 'currency' ? '원' : '건');
  };
  const useMetricTotals = testMode || perfMode;
  return definitions.map(definition => {
    const matchedRows = rows.filter(row => row.kpi === definition.kpi);
    const needsPerfTotals = perfMode && ['impressions', 'clicks'].includes(definition.metric)
      && !matchedRows.some(row => row[definition.metric] != null);
    const goalRows = needsPerfTotals ? rows : matchedRows;
    const values = useMetricTotals
      ? { actual: withMediaRates(goalRows.reduce(addMediaTotals, { ...blankMediaTotals })), target: withMediaRates(goalRows.map(row => row.target).reduce(addMediaTotals, { ...blankMediaTotals })) }
      : aggregate(goalRows);
    const targetValue = useMetricTotals ? values.target[definition.metric] : metricValue(definition.metric, values.target);
    const target = perfMode && targetValue === 0 ? null : targetValue;
    const actual = useMetricTotals ? values.actual[definition.metric] : metricValue(definition.metric, values.actual);
    const gap = actual - target;
    const sign = gap > 0 ? '+' : gap < 0 ? '−' : '';
    const gapValue = actual == null || target == null ? '–' : sign + format(Math.abs(gap), definition, true);
    return `<article style="--goal-color:${definition.color}"><div class="goal-kpi-top"><span>${definition.label} · ${definition.metricLabel}</span></div><div class="goal-kpi-value"><strong>${gapValue}</strong></div><div class="goal-kpi-meta"><span>목표 <b>${format(target, definition)}</b></span><span>달성 <b>${format(actual, definition)}</b></span></div></article>`;
  }).join('');
}

let dailyBusinessFilter = false;
let otherReportBusiness = 'all';

function updateCampaignBusinessOptions(hash = window.location.hash) {
  const businessSelect = document.querySelector('#campaign-business');
  const daily = dailyReportBrands.has(hash);
  let selected = businessSelect.value;
  if (daily && !dailyBusinessFilter) otherReportBusiness = selected;
  if (!daily && dailyBusinessFilter) selected = otherReportBusiness;
  dailyBusinessFilter = daily;
  const test = isTestReport(hash);
  const campaignSelect = document.querySelector('#campaign-select');
  const available = getAvailableBusinesses(campaignFilterRows, test ? campaignSelect.value : 'all');
  const dailyBusinesses = ['PERF', 'MKT'];
  const businesses = daily ? dailyBusinesses : test ? available
    : [...dailyBusinesses, ...available.filter(business => !dailyBusinesses.includes(business))];
  const options = businesses.map(business => new Option(business, business));
  if (!daily) options.unshift(new Option('통합', 'all'));
  businessSelect.replaceChildren(...options);
  businessSelect.value = options.some(option => option.value === selected) ? selected : options[0].value;
  businessSelect.disabled = businesses.length === 0;
}

function updateCampaignDrilldown(level = 'campaign') {
  if (level === 'campaign') updateCampaignBusinessOptions();
  const businessSelect = document.querySelector('#campaign-business');
  const campaignSelect = document.querySelector('#campaign-select');
  const business = businessSelect.value;
  const campaign = campaignSelect.value;
  campaignMediaOptions = campaignFilterRows.length
    ? getAvailableMedia(campaignFilterRows, campaign, business)
    : legacyCampaignMediaOptions;
  selectedCampaignMedia = new Set(campaignMediaOptions);
  renderCampaignMediaOptions(campaignMediaOptions);
  syncSelectedCampaignPeriod();
  if (isTestReport()) renderCampaignReport();
}

function renderCampaignMediaOptions(media) {
  const escapeHtml = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  const options = document.querySelector('#campaign-media-options');
  options.innerHTML = `<label class="select-all"><input type="checkbox" value="all" ${media.length && selectedCampaignMedia.size === media.length ? 'checked' : ''}><span>전체 매체</span></label>${media.map(channel => `<label><input type="checkbox" value="${escapeHtml(channel)}" ${selectedCampaignMedia.has(channel) ? 'checked' : ''}><span>${escapeHtml(channel)}</span></label>`).join('')}`;
  const summary = document.querySelector('#campaign-media-summary');
  summary.textContent = selectedCampaignMedia.size === media.length ? '전체 매체' : selectedCampaignMedia.size === 1 ? [...selectedCampaignMedia][0] : `${selectedCampaignMedia.size}개 매체`;
}

function handleCampaignMediaChange(input) {
  const mediaInputs = [...document.querySelectorAll('#campaign-media-options input:not([value="all"])')];
  if (input.value === 'all') selectedCampaignMedia = input.checked ? new Set(mediaInputs.map(item => item.value)) : new Set();
  else input.checked ? selectedCampaignMedia.add(input.value) : selectedCampaignMedia.delete(input.value);
  mediaInputs.forEach(item => { item.checked = selectedCampaignMedia.has(item.value); });
  const allInput = document.querySelector('#campaign-media-options input[value="all"]');
  allInput.checked = mediaInputs.length > 0 && selectedCampaignMedia.size === mediaInputs.length;
  document.querySelector('#campaign-media-summary').textContent = allInput.checked ? '전체 매체' : selectedCampaignMedia.size === 1 ? [...selectedCampaignMedia][0] : selectedCampaignMedia.size ? `${selectedCampaignMedia.size}개 매체` : '매체 선택';
  if (isTestReport()) renderCampaignReport();
  else refreshCampaignTabData();
}

function renderWeeklyGaTable(rows = []) {
  const tableBody = document.querySelector('#campaign-table-body');
  const businessMode = weeklyGaViewMode === 'business';
  document.querySelector('#weekly-business-header').hidden = !businessMode;
  const columnCount = businessMode ? 13 : 12;
  if (!rows.length) {
    tableBody.innerHTML = `<tr><td colspan="${columnCount}" class="empty-state">선택한 조건의 GA 주차 데이터가 없습니다.</td></tr>`;
    return;
  }
  const delta = (current, previous, invert = false) => {
    if (previous === undefined || previous === null || previous === 0) return '<small class="ga-delta neutral">기준 주차</small>';
    const change = (current - previous) / previous * 100;
    const positive = invert ? change <= 0 : change >= 0;
    return `<small class="ga-delta ${positive ? 'up' : 'down'}">${change >= 0 ? '▲' : '▼'} ${Math.abs(change).toFixed(1)}%</small>`;
  };
  const duration = seconds => `${Math.floor(seconds / 60)}분 ${String(seconds % 60).padStart(2, '0')}초`;
  const cell = (value, comparison, formatted = number.format(value), invert = false) => value == null ? '<td>–</td>' : `<td data-sort-value="${value}"><div class="ga-cell"><strong>${formatted}</strong>${delta(value, comparison, invert)}</div></td>`;
  const modeRows = rows.filter(row => (row.viewMode ?? 'combined') === weeklyGaViewMode
    && (!businessMode || ['MKT', 'PERF'].includes(row.business)));
  const selectedStart = new Date(`${startDate.value}T00:00:00`);
  const selectedEnd = new Date(`${endDate.value}T00:00:00`);
  const visibleRows = modeRows.filter(row => {
    const monday = new Date(`${row.weekStart}T00:00:00`);
    return monday <= selectedEnd && addDays(monday, 6) >= selectedStart;
  }).slice(-13);
  if (!visibleRows.length) {
    tableBody.innerHTML = `<tr><td colspan="${columnCount}" class="empty-state">선택한 기간의 GA 주차 데이터가 없습니다.</td></tr>`;
    return;
  }
  tableBody.innerHTML = visibleRows.map((row, rowIndex) => {
    const originalIndex = modeRows.indexOf(row);
    const previous = [...modeRows.slice(0, originalIndex)].reverse().find(item => !businessMode || item.business === row.business);
    const newUserShare = mediaRatio(row.newUsers, row.users, 100);
    const previousNewUserShare = mediaRatio(previous?.newUsers, previous?.users, 100);
    const conversionRate = mediaRatio(row.purchases, row.sessions, 100);
    const previousConversionRate = mediaRatio(previous?.purchases, previous?.sessions, 100);
    const cartRate = mediaRatio(row.carts, row.sessions, 100);
    const previousCartRate = mediaRatio(previous?.carts, previous?.sessions, 100);
    const monday = new Date(`${row.weekStart}T00:00:00`);
    const sunday = addDays(monday, 6);
    const rangeStart = monday < selectedStart ? selectedStart : monday;
    const rangeEnd = sunday > selectedEnd ? selectedEnd : sunday;
    const weekStart = `${String(monday.getFullYear()).slice(-2)}-${String(monday.getMonth() + 1).padStart(2, '0')}-${String(monday.getDate()).padStart(2, '0')} 주차`;
    const weekRange = `${rangeStart.getMonth() + 1}/${rangeStart.getDate()}–${rangeEnd.getMonth() + 1}/${rangeEnd.getDate()}`;
    const showWeek = !businessMode || visibleRows[rowIndex - 1]?.weekStart !== row.weekStart;
    const weekRowspan = businessMode ? visibleRows.filter(item => item.weekStart === row.weekStart).length : 1;
    const weekCell = showWeek ? `<td class="week-column" rowspan="${weekRowspan}"><strong>${weekStart}</strong><small class="week-basis">${weekRange}</small></td>` : '';
    return `<tr>${weekCell}${businessMode ? `<td class="business-column"><strong>${row.business}</strong></td>` : ''}${cell(row.sessions, previous?.sessions)}${cell(row.duration, previous?.duration, duration(row.duration))}${cell(row.scrolls, previous?.scrolls)}${cell(row.users, previous?.users)}${cell(row.newUsers, previous?.newUsers)}${cell(newUserShare, previousNewUserShare, formatMediaValue(newUserShare, 1))}${cell(row.carts, previous?.carts)}${cell(row.purchases, previous?.purchases)}${cell(row.revenue, previous?.revenue)}${cell(conversionRate, previousConversionRate, formatMediaValue(conversionRate, 2))}${cell(cartRate, previousCartRate, formatMediaValue(cartRate, 2))}</tr>`;
  }).join('');
}

function renderCampaignTrend(rows) {
  const chart = document.querySelector('#campaign-trend-chart');
  const selectedTrendMetrics = reportTrendMetrics();
  if (!rows.length || !selectedTrendMetrics.length) {
    chart.innerHTML = `<p class="empty-state">${rows.length ? '표시할 지표 카드를 선택하세요.' : '선택한 조건의 추이 데이터가 없습니다.'}</p>`;
    document.querySelector('#trend-series-legend').innerHTML = '';
    return;
  }
  const sumKeys = ['impressions', 'clicks', 'views', 'cost', 'purchases', 'conversions', 'revenue', 'mediaRevenue'];
  const calculateDerived = item => ({
    ...item, cpm: mediaRatio(item.cost, item.impressions, 1000), ctr: mediaRatio(item.clicks, item.impressions, 100),
    cpc: mediaRatio(item.cost, item.clicks),
    cpv: mediaRatio(item.cost, item.views), purchaseRate: mediaRatio(item.conversions, item.clicks, 100),
    vtr: mediaRatio(item.views, item.impressions, 100), cvr: mediaRatio(item.purchases, item.clicks, 100),
    cpo: mediaRatio(item.cost, item.conversions), roas: mediaRatio(item.revenue, item.cost, 100),
    mediaRoas: mediaRatio(item.mediaRevenue, item.cost, 100),
  });
  let points;
  if (trendTimeUnit === 'daily') {
    points = rows.slice(-31);
  } else {
    const weeks = new Map();
    rows.forEach(row => {
      const date = new Date(`${row.date}T00:00:00`);
      const monday = addDays(date, -(date.getDay() === 0 ? 6 : date.getDay() - 1));
      const key = toInputDate(monday);
      if (!weeks.has(key)) weeks.set(key, { date: key, ...Object.fromEntries(sumKeys.map(metric => [metric, null])) });
      const week = weeks.get(key);
      sumKeys.forEach(metric => { if (row[metric] != null) week[metric] = (week[metric] ?? 0) + row[metric]; });
    });
    points = [...weeks.values()].slice(-13).map(calculateDerived);
  }
  const labels = points.map(point => {
    const date = new Date(`${point.date}T00:00:00`);
    const short = value => `${value.getMonth() + 1}/${value.getDate()}`;
    return trendTimeUnit === 'daily' ? short(date) : `${short(date)}–${short(addDays(date, 6))}`;
  });
  const width = 780, height = 125, left = 34, right = 24, top = 10, bottom = 20;
  const step = points.length > 1 ? (width - left - right) / (points.length - 1) : 0;
  const plotStartX = points.length > 1 ? left : (left + width - right) / 2;
  const definitions = reportKpiDefinitions();
  const series = selectedTrendMetrics.map((key, seriesIndex) => {
    const definition = definitions.find(item => item.key === key);
    const values = points.map(point => point[key]);
    const max = Math.max(...values) * 1.08 || 1;
    return { ...definition, values, max, color: trendColors[seriesIndex] };
  });
  const displayRatios = isTestReport() ? series.map(item => item.values.map(value => value == null ? null : value / item.max)) : separateTrendLines(series);
  series.forEach((item, seriesIndex) => {
    item.displayRatios = displayRatios[seriesIndex];
    item.path = item.displayRatios.map((ratio, index) => ratio == null ? '' : `${index && item.displayRatios[index - 1] != null ? 'L' : 'M'} ${plotStartX + index * step} ${top + (height-top-bottom) * (1-ratio)}`).join(' ');
  });
  document.querySelector('#trend-series-legend').innerHTML = series.map(item => `<span style="--series-color:${item.color}"><i></i><b>${item.label}</b></span>`).join('');
  const ariaValue = (item, index) => `${item.label} ${formatTrendValue(item.key, item.values[index])}`;
  const hitWidth = points.length > 1 ? step : width - left - right;
  const labelInterval = Math.max(1, Math.ceil(labels.length / 7));
  const axisLabels = labels.map((label, index) => index % labelInterval === 0 || index === labels.length - 1 ? `<text class="daily-label" x="${plotStartX+index*step}" y="${height-7}" text-anchor="middle">${label}</text>` : '').join('');
  chart.innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${series.map(item => item.label).join(', ')} 추이">${[0,1,2,3,4].map(i => `<line class="daily-grid" x1="${left}" y1="${top+i*(height-top-bottom)/4}" x2="${width-right}" y2="${top+i*(height-top-bottom)/4}"/>`).join('')}<line class="campaign-hover-line" x1="0" y1="${top}" x2="0" y2="${height-bottom}"/>${series.map(item => `<path class="campaign-series-line" style="--series-color:${item.color}" d="${item.path}"/>${item.values.map((value,index) => value == null ? '' : `<circle class="campaign-series-point" style="--series-color:${item.color}" cx="${plotStartX+index*step}" cy="${top+(height-top-bottom)*(1-item.displayRatios[index])}" r="3"/>`).join('')}`).join('')}${axisLabels}${labels.map((label,index) => `<rect class="campaign-chart-hit" x="${points.length === 1 ? left : Math.max(0, plotStartX+index*step-step/2)}" y="${top}" width="${points.length === 1 ? hitWidth : index === 0 || index === labels.length-1 ? step/2+18 : step}" height="${height-top-bottom}" tabindex="0" data-index="${index}" aria-label="${label}, ${series.map(item => ariaValue(item,index)).join(', ')}"/>`).join('')}</svg><div class="campaign-chart-tooltip" role="status"></div>`;
  bindCampaignTrendTooltip(series, labels, { width, left: plotStartX, step });
}

function makeTrendDateLabels(unit, count) {
  const selectedEnd = endDate?.value ? new Date(`${endDate.value}T00:00:00`) : new Date();
  const shortDate = date => `${date.getMonth() + 1}/${date.getDate()}`;
  if (unit === 'daily') return Array.from({ length: count }, (_, index) => shortDate(addDays(selectedEnd, index - count + 1)));
  const day = selectedEnd.getDay();
  const lastMonday = addDays(selectedEnd, -(day === 0 ? 6 : day - 1));
  return Array.from({ length: count }, (_, index) => {
    const monday = addDays(lastMonday, (index - count + 1) * 7);
    return `${shortDate(monday)}–${shortDate(addDays(monday, 6))}`;
  });
}

function separateTrendLines(series) {
  if (series.length < 2) return series.map(item => item.values.map(value => value == null ? null : value / item.max));
  const pointCount = series[0].values.length;
  const output = series.map(() => Array(pointCount).fill(null));
  const minimumGap = .075;
  for (let pointIndex = 0; pointIndex < pointCount; pointIndex += 1) {
    const ranked = series.flatMap((item, seriesIndex) => item.values[pointIndex] == null ? [] : [{ seriesIndex, ratio: item.values[pointIndex] / item.max }])
      .sort((a, b) => a.ratio - b.ratio || a.seriesIndex - b.seriesIndex);
    if (!ranked.length) continue;
    for (let index = 1; index < ranked.length; index += 1) ranked[index].ratio = Math.max(ranked[index].ratio, ranked[index - 1].ratio + minimumGap);
    const upperOverflow = Math.max(0, ranked.at(-1).ratio - .94);
    ranked.forEach(item => { item.ratio -= upperOverflow; });
    const lowerOverflow = Math.max(0, .06 - ranked[0].ratio);
    ranked.forEach(item => { item.ratio += lowerOverflow; output[item.seriesIndex][pointIndex] = item.ratio; });
  }
  return output;
}

function formatTrendValue(key, value) {
  if (value == null) return '–';
  if (['roas', 'mediaRoas'].includes(key)) return `${value.toFixed(0)}%`;
  if (['ctr', 'vtr', 'cvr', 'purchaseRate'].includes(key)) return `${value.toFixed(2)}%`;
  return number.format(Math.round(value));
}

function bindCampaignTrendTooltip(series, labels, dimensions) {
  const chart = document.querySelector('#campaign-trend-chart');
  const tooltip = chart.querySelector('.campaign-chart-tooltip');
  const hoverLine = chart.querySelector('.campaign-hover-line');
  const show = target => {
    const index = Number(target.dataset.index);
    tooltip.innerHTML = `<strong>${trendTimeUnit === 'weekly' ? `${labels[index]} · 월–일` : labels[index]}</strong>${series.map(item => `<span><i style="background:${item.color};box-shadow:0 0 7px ${item.color}"></i><em>${item.label}</em><b>${formatTrendValue(item.key, item.values[index])}</b></span>`).join('')}`;
    const x = dimensions.left + index * dimensions.step;
    hoverLine.setAttribute('x1', x);
    hoverLine.setAttribute('x2', x);
    hoverLine.classList.add('visible');
    const ratio = x / dimensions.width;
    tooltip.style.left = `${Math.min(Math.max(ratio * chart.clientWidth, 90), chart.clientWidth - 90)}px`;
    tooltip.classList.add('visible');
  };
  const hide = () => { tooltip.classList.remove('visible'); hoverLine.classList.remove('visible'); };
  chart.querySelectorAll('.campaign-chart-hit').forEach(area => {
    area.addEventListener('mouseenter', () => show(area));
    area.addEventListener('mouseleave', hide);
    area.addEventListener('focus', () => show(area));
    area.addEventListener('blur', hide);
  });
}

function toggleTrendMetric(key) {
  const selected = reportTrendMetrics();
  const selectedIndex = selected.indexOf(key);
  if (selectedIndex >= 0) selected.splice(selectedIndex, 1);
  else {
    if (selected.length === 3) selected.shift();
    selected.push(key);
  }
  renderCampaignReport();
}

function updatePeriodStackVisibility() {
  const stack = document.querySelector('.overview-period-stack');
  stack.hidden = [...stack.querySelectorAll('.period-control')].every(control => control.hidden);
}

const isTestReport = (hash = window.location.hash) => hash === '#test-report';
const isMediaProductReport = (hash = window.location.hash) => hash === '#media-product-report';
const isGaReport = (hash = window.location.hash) => hash === '#ga-report';
const dailyReportBrands = new Map([['#report-daily', 'BY'], ['#report-daily-bk', 'BK']]);
let dailyBoardModule;
const primaryReportRoutes = new Map([
  ['#report-summary', 'summary'], ['#report-media', 'media'], ['#report-creative', 'creative'], ['#report-mix', 'mix'],
  ...[...dailyReportBrands.keys()].map(hash => [hash, 'media']),
]);
const isPrimaryReport = (hash = window.location.hash) => primaryReportRoutes.has(hash);
const isCampaignReport = (hash = window.location.hash) => hash === '#campaign-report' || isTestReport(hash) || isPrimaryReport(hash);
const campaignBrand = (hash = window.location.hash) => isTestReport(hash) ? 'all' : dailyReportBrands.get(hash) ?? document.querySelector('#campaign-brand').value;
const campaignOptionsKey = () => isTestReport() ? 'test'
  : window.location.hash === '#report-mix' && campaignBrand() === 'BK' ? 'BK-mix' : campaignBrand();
const activeCampaignTab = () => document.querySelector('[data-report-tab].active')?.dataset.reportTab ?? 'summary';

function updateDailyPerformanceLayout(hash = window.location.hash) {
  const business = document.querySelector('#campaign-business').value;
  const daily = dailyReportBrands.has(hash);
  const tables = Object.entries(dailyPerformanceFormats).flatMap(([unit, format]) => {
    const wrapper = document.querySelector(`[data-daily-performance-business="${unit}"]`);
    const visible = daily && business === unit;
    wrapper.hidden = !visible;
    const range = wrapper.querySelector('.panel-subtitle');
    range.hidden = !visible || business !== 'all';
    return visible ? [{ unit, ...format, body: wrapper.querySelector('tbody'), range,
      columnCount: format.attributes.length + format.targets.length + actualColumnCount(format.groups) }] : [];
  });
  const singleBusiness = tables.length === 1;
  document.querySelector('.performance-progress-row').hidden = daily;
  document.querySelector('.media-weekly-panel').hidden = daily;
  document.querySelector('#campaign-daily-section-number').textContent = `${daily ? '02' : '03'} · DAILY MEDIA PERFORMANCE`;
  if (!isPrimaryReport(hash)) {
    breakdownReady = false;
    renderMediaBreakdown();
  }
  document.querySelector('#campaign-media-performance-wrap').hidden = singleBusiness;
  document.querySelector('#mkt-daily-period-controls').hidden = !tables.length;
  document.querySelector('#by-board-add').textContent = tables.length ? '데일리리포트 작성' : '글 작성';
  return { tables, singleBusiness, daily };
}

function applyDailyBoardScope({ business, campaign }) {
  const businessSelect = document.querySelector('#campaign-business');
  const campaignSelect = document.querySelector('#campaign-select');
  if (campaignSelect.disabled || campaignOptionsMode !== campaignOptionsKey()
    || ![...businessSelect.options].some(option => option.value === business)
    || (campaign !== 'all' && !campaignChoicesFor(business).includes(campaign))) return false;
  if (businessSelect.value === business && campaignSelect.value === campaign) return true;
  businessSelect.value = business;
  setCampaignChoices(campaign);
  updateCampaignDrilldown('campaign');
  showCampaignTab(activeCampaignTab());
  return true;
}

function updateDailyBoard(hash = window.location.hash) {
  const board = document.querySelector('#by-daily-board');
  const brand = dailyReportBrands.get(hash);
  if (!brand || campaignOptionsMode !== campaignOptionsKey()) {
    board.hidden = true;
    return;
  }
  const finishLoading = beginReportLoad('board-module');
  const stillActive = () => dailyReportBrands.get(window.location.hash) === brand && campaignOptionsMode === campaignOptionsKey();
  dailyBoardModule ??= import('./by-daily-board.js');
  dailyBoardModule.then(({ showDailyBoard }) => {
    if (!stillActive()) return;
    showDailyBoard(brand, appliedMediaPeriod?.end ?? endDate.value, {
      business: document.querySelector('#campaign-business').value,
      campaign: document.querySelector('#campaign-select').value || 'all',
    }, { onScopeChange: applyDailyBoardScope, beginLoading: () => beginReportLoad('board-posts') });
  }).catch(() => {
    if (!stillActive()) return;
    board.setAttribute('aria-label', `${brand} 데일리리포트 게시판`);
    board.hidden = false;
    document.querySelector('#by-board-status').textContent = '게시판을 불러오지 못했습니다. Launcher 미리보기를 다시 실행해 주세요.';
  }).finally(finishLoading);
}

function campaignFilterParams({ includePeriod = false } = {}) {
  const params = new URLSearchParams({ campaign: document.querySelector('#campaign-select').value });
  if (!isTestReport()) {
    params.set('brand', campaignBrand());
    params.set('business', document.querySelector('#campaign-business').value);
    params.set('media', [...selectedCampaignMedia].join(','));
  }
  if (includePeriod) {
    params.set('start', startDate.value);
    params.set('end', endDate.value);
  }
  return params;
}

function positionCampaignFilters(inHeader) {
  const header = document.querySelector('.page-header-controls');
  const brand = document.querySelector('#campaign-brand-filter');
  const business = document.querySelector('#campaign-business-filter');
  const campaign = document.querySelector('#campaign-global-filter');
  const media = document.querySelector('.campaign-media-control');
  if (inHeader && !header.contains(business)) {
    header.append(brand, business, campaign, media);
  } else if (!inHeader && header.contains(business)) {
    document.querySelector('#test-report-data-label').after(campaign);
    document.querySelector('#campaign-summary-filters').append(business, media);
  }
  brand.hidden = !inHeader || dailyReportBrands.has(window.location.hash);
}

function updateCampaignPeriodControls(campaignMode, testMode, tab) {
  const fixed = campaignMode && testMode && tab === 'media';
  const unavailable = campaignMode && testMode && tab === 'mix';
  document.querySelector('#primary-period-control').hidden = fixed || unavailable;
  document.querySelector('#selected-campaign-period').hidden = !campaignMode || fixed || unavailable;
  document.querySelector('#campaign-fixed-period').hidden = !fixed;
  document.querySelector('#campaign-unavailable-period').hidden = !unavailable;
  const compare = campaignMode && !testMode && tab === 'summary';
  document.querySelector('#campaign-comparison-period').hidden = !compare;
  updatePeriodStackVisibility();
}

function currentReportRoute() {
  const hash = window.location.hash;
  if (isPrimaryReport(hash) || isGaReport(hash) || hash === '#work-history') return hash;
  window.history.replaceState(null, '', '#report-summary');
  return '#report-summary';
}

function showReportView(hash = currentReportRoute()) {
  if (campaignPeriodDraft) closePeriodPicker();
  updateReportLoading();
  const campaignMode = isCampaignReport(hash);
  const testMode = isTestReport(hash);
  const dailyBrand = dailyReportBrands.get(hash);
  const changedBusinessOptions = campaignMode && dailyBusinessFilter !== Boolean(dailyBrand);
  if (changedBusinessOptions) updateCampaignBusinessOptions(hash);
  updateDailyPerformanceLayout(hash);
  const report = document.querySelector('#campaign-report');
  const changedSource = (report.dataset.testMode === 'true') !== testMode;
  const mediaScope = `${campaignBrand(hash)}:${isPrimaryReport(hash)}`;
  const changedMediaScope = report.dataset.mediaScope !== mediaScope;
  report.dataset.mediaScope = mediaScope;
  report.dataset.testMode = String(testMode);
  report.dataset.primaryReport = String(isPrimaryReport(hash));
  const primaryTab = primaryReportRoutes.get(hash);
  if (primaryTab && primaryTab !== activeCampaignTab()) showCampaignTab(primaryTab, { load: false, persist: false });
  report.querySelectorAll('.report-tabs [data-report-tab]').forEach(button => {
    const mediaTab = button.dataset.reportTab === 'media';
    button.hidden = Boolean(dailyBrand) && !mediaTab;
    if (mediaTab) button.textContent = dailyBrand ? `${dailyBrand} 데일리리포트` : '매체 데이터';
  });
  report.querySelector('.media-report-header').hidden = Boolean(dailyBrand);
  const showKpiAchievement = isPrimaryReport(hash);
  document.querySelector('#goal-kpi-caption').textContent = showKpiAchievement ? 'KPI ACHIEVEMENT' : 'GOAL KPI GAP';
  document.querySelector('#goal-kpi-title').textContent = showKpiAchievement ? '목표별 KPI 달성 현황' : '목표별 KPI GAP';
  updateDailyBoard(hash);
  document.querySelectorAll('[data-report-cpo]').forEach(header => { header.hidden = testMode; });
  document.querySelector('#media-performance-business-header').hidden = !testMode;
  document.querySelector('#media-performance-attribute-group').colSpan = testMode ? 5 : 4;
  document.querySelector('#campaign-media-period-description').textContent = testMode ? '매체별 운영 시작일부터 전일까지 누적' : '선택 기간의 매체별 성과';
  document.querySelector('#campaign-weekly-period').textContent = testMode ? '전일까지 누적' : '선택 기간';
  document.querySelector('#campaign-daily-description').textContent = testMode ? '전일까지의 실제 일자별 성과' : '선택 기간의 일자별 성과';
  document.querySelectorAll('[data-report-purchase-group]').forEach(header => { header.colSpan = testMode ? testPurchaseColumns.length : purchaseColumns.length; });
  document.querySelector('#test-report-data-label').hidden = !testMode;
  document.querySelector('#campaign-report-data-label').hidden = testMode;
  document.querySelector('#campaign-report-title').textContent = testMode ? '테스트 리포트' : '캠페인 개요';
  const salesRule = 'SALES에는 다른 캠페인으로 분류되지 않은 실적을 집계합니다.';
  document.querySelector('#campaign-summary-description').textContent = testMode ? salesRule : '–는 원본 시트에 조회값이 없는 지표입니다.';
  document.querySelector('#campaign-media-description').textContent = testMode ? `–는 원본 데이터 미수집을 뜻합니다. ${salesRule}` : '매체별 성과를 요약·주차·일자 기준으로 확인합니다.';
  if (changedSource || changedMediaScope) {
    mediaReportPeriodMode = null;
    ++campaignMetricRequestId;
    ++campaignMediaTableRequestId;
    latestWeeklyGaRows = [];
    document.querySelector('#campaign-media-detail-body').innerHTML = '';
    latestWeeklyMediaRows = [];
    latestWeeklyMediaTotal = {};
    latestWeeklyMediaBusinessProgress = [];
    latestMediaDetailRows = [];
    latestMediaDailyRows = [];
    latestMediaCreativeRows = [];
    latestMediaHistoryRows = [];
    renderBusinessProgress([], []);
    renderGoalKpiGaps([]);
    renderWeeklyMediaTable();
    renderDailyMediaPerformance([]);
    if (mediaDetailDialog.open) mediaDetailDialog.close();
  }
  const mediaProductMode = isMediaProductReport(hash);
  const gaReportMode = isGaReport(hash);
  const historyMode = hash === '#work-history';
  document.querySelector('#work-history').hidden = !historyMode;
  if (historyMode) loadHistory();
  document.querySelector('#overview-view').hidden = campaignMode || mediaProductMode || gaReportMode || historyMode;
  document.querySelector('#media-product-report').hidden = !mediaProductMode;
  document.querySelector('#ga-report').hidden = !gaReportMode;
  report.hidden = !campaignMode;
  const downloads = document.querySelector('.report-export-bar');
  if (campaignMode) report.querySelector('.report-tabs').append(downloads);
  else document.querySelector('#export-status').before(downloads);
  const pageHeader = document.querySelector('.page-header');
  pageHeader.hidden = historyMode;
  pageHeader.querySelector(':scope > div:first-child').hidden = true;
  document.querySelector('#campaign-global-filter').hidden = !campaignMode;
  for (const id of ['ga-business-filter','ga-campaign-filter']) {
    document.getElementById(id).hidden = !gaReportMode;
  }
  updateCampaignPeriodControls(campaignMode, testMode, activeCampaignTab());
  pageHeader.classList.toggle('campaign-period-header', campaignMode || gaReportMode);
  pageHeader.classList.toggle('campaign-overview-header', (campaignMode && !testMode) || gaReportMode);
  positionCampaignFilters(campaignMode && !testMode);
  if (validDateRange(startDate.value, endDate.value)) updatePeriodLabel(hash);
  const activeRoute = hash || '#overview';
  document.querySelectorAll('.sidebar nav a').forEach(link => link.classList.toggle('active', link.hash === activeRoute));
  if (hash === '#overview' || (!hash && changedSource)) render();
  if (mediaProductMode) renderMediaProductReport();
  if (gaReportMode) renderGaReport();
  if (campaignMode) {
    if (campaignOptionsMode !== campaignOptionsKey()) loadCampaignOptions();
    else {
      if (changedBusinessOptions && !testMode) {
        setCampaignChoices(selectedCampaign);
        updateCampaignDrilldown('business');
      } else syncSelectedCampaignPeriod();
      if (testMode) renderCampaignReport();
      else refreshCampaignTabData();
    }
    window.requestAnimationFrame(updateCampaignStickyOffsets);
  }
}

function updateCampaignStickyOffsets() {
  const header = document.querySelector('.page-header.campaign-period-header');
  const tabs = document.querySelector('#campaign-report > .report-tabs');
  if (!header || !tabs) return;
  document.documentElement.style.setProperty('--campaign-header-height', `${header.offsetHeight}px`);
  document.documentElement.style.setProperty('--campaign-tabs-height', `${tabs.offsetHeight}px`);
}

function showCampaignTab(tab, { load = true, persist = true } = {}) {
  if (!['summary', 'media', 'creative', 'mix'].includes(tab)) tab = 'summary';
  if (tab !== activeCampaignTab()) closePeriodPicker();
  const campaignMode = isCampaignReport();
  const summary = tab === 'summary';
  const media = tab === 'media';
  const creative = tab === 'creative';
  const mix = tab === 'mix';
  document.querySelector('#campaign-summary-tab').hidden = !summary;
  document.querySelector('#campaign-media-tab').hidden = !media;
  document.querySelector('#campaign-creative-tab').hidden = !creative;
  document.querySelector('#campaign-mix-tab').hidden = !mix;
  updateCampaignPeriodControls(campaignMode, isTestReport(), tab);
  positionCampaignFilters(campaignMode && !isTestReport());
  if (campaignMode) window.requestAnimationFrame(updateCampaignStickyOffsets);
  document.querySelectorAll('[data-report-tab]').forEach(button => {
    const active = button.dataset.reportTab === tab;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  });
  const selectedCampaign = document.querySelector('#campaign-select').value;
  document.querySelectorAll('.campaign-tab-panel').forEach(panel => {
    panel.dataset.campaign = selectedCampaign;
  });
  if (load && (!summary || !isTestReport())) refreshCampaignTabData(tab);
  if (persist) saveCampaignReportTab(tab);
}

function refreshCampaignTabData(tab = activeCampaignTab()) {
  if (document.querySelector('#campaign-select').disabled) return;
  if (tab === 'media') {
    applyMediaProgressColors();
    loadCampaignMediaTable();
  } else if (tab === 'creative') {
    if (!isPrimaryReport()) loadCampaignCreatives();
    loadCreativePerformance();
  } else if (tab === 'mix') loadCampaignMediaMix();
  else renderCampaignReport();
}
const creativeMediaOptions = campaign => getAvailableMedia(
  isTestReport() ? campaignFilterRows.filter(row => row.target) : campaignFilterRows,
  campaign,
  'all',
);

function updateCreativeUploadState() {
  const campaign = document.querySelector('#campaign-select').value;
  const mediaSelect = document.querySelector('#creative-media');
  const previousMedia = mediaSelect.value;
  const mediaOptions = campaign && campaign !== 'all' ? creativeMediaOptions(campaign) : [];
  mediaSelect.replaceChildren();
  if (mediaOptions.length) {
    mediaOptions.forEach(media => {
      const option = document.createElement('option');
      option.value = media;
      option.textContent = media;
      mediaSelect.append(option);
    });
    mediaSelect.value = mediaOptions.includes(previousMedia) ? previousMedia : mediaOptions[0];
  } else {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = campaign && campaign !== 'all' ? '등록 가능한 매체가 없습니다' : '캠페인을 먼저 선택해 주세요';
    mediaSelect.append(option);
  }
  const enabled = Boolean(campaign && campaign !== 'all' && mediaOptions.length);
  const form = document.querySelector('#creative-upload-form');
  const guide = document.querySelector('#creative-campaign-guide');
  document.querySelector('#creative-upload-open').disabled = !enabled;
  form.querySelectorAll('input, select, button').forEach(control => { control.disabled = !enabled; });
  guide.textContent = enabled ? `‘${campaign}’ 캠페인의 실제 운영 매체 중 선택해 등록합니다.` : campaign && campaign !== 'all' ? '선택한 캠페인에 등록 가능한 매체가 없습니다.' : '상단에서 캠페인을 선택해야 업로드할 수 있습니다.';
  form.classList.toggle('disabled', !enabled);
  return enabled;
}

function renderCreativeLabelSuggestions(query = '') {
  const suggestions = document.querySelector('#creative-label-suggestions');
  const needle = query.trim().toLocaleLowerCase('ko-KR');
  const labels = creativeLabelHistory.filter(label => !needle || label.toLocaleLowerCase('ko-KR').includes(needle));
  suggestions.innerHTML = labels.length
    ? labels.map(label => `<button type="button" role="option" data-creative-label="${escapeHtml(label)}">${escapeHtml(label)}</button>`).join('')
    : '<p>등록 이력이 있는 라벨이 없습니다.</p>';
  suggestions.hidden = false;
}

let campaignCreativeRequestId = 0;
const creativeKstDate = new Intl.DateTimeFormat('en-CA', { dateStyle: 'short', timeZone: 'Asia/Seoul' });

let creativePerformanceRequestId = 0;
let creativePerformanceRows = [];
let creativePerformanceSort = { key: 'cost', direction: 'desc' };
const creativePerformanceMetrics = [...mediaColumns, ...testPurchaseColumns, ...gaConversionColumns];
const creativePerformanceBody = document.querySelector('#campaign-creative-performance-body');
creativePerformanceBody.addEventListener('click', event => {
  const button = event.target.closest('.sales-creative-image');
  if (!button) return;
  const thumbnail = button.querySelector('img');
  const width = thumbnail.naturalWidth || 480;
  const height = thumbnail.naturalHeight || 600;
  const scale = Math.min(1, (screen.availWidth - 48) / width, (screen.availHeight - 120) / height);
  const w = Math.max(100, Math.round(width * scale));
  const h = Math.max(100, Math.round(height * scale));
  const left = Math.round(window.screenX + (window.outerWidth - w) / 2);
  const top = Math.round(window.screenY + (window.outerHeight - h) / 2);
  const popup = window.open('', '_blank', `popup=yes,width=${w},height=${h},left=${left},top=${top},resizable=yes`);
  const doc = popup?.document ?? document;
  const preview = doc.createElement('img');
  preview.alt = thumbnail.alt;
  preview.title = '클릭하거나 Esc 키를 누르면 닫힙니다';
  preview.style.cssText = 'display:block;max-width:100%;max-height:100vh;object-fit:contain;cursor:zoom-out';
  if (popup) {
    popup.opener = null;
    doc.title = thumbnail.alt;
    doc.body.style.cssText = 'margin:0;display:grid;place-items:center;height:100vh;background:#10131b';
    doc.body.append(preview);
    doc.body.addEventListener('click', () => popup.close());
    popup.addEventListener('keydown', e => { if (e.key === 'Escape') popup.close(); });
  } else {
    const dialog = document.createElement('dialog');
    dialog.style.cssText = 'padding:0;border:0;max-width:95vw;max-height:95vh';
    preview.style.maxHeight = '95vh';
    dialog.append(preview);
    dialog.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    document.body.append(dialog);
    dialog.showModal();
  }
  preview.src = thumbnail.src;
});
const creativePerformanceHeader = creativePerformanceBody.closest('table').tHead.rows[1];

creativePerformanceHeader.insertAdjacentHTML('beforeend', creativePerformanceMetrics.map(([key, label]) =>
  `<th scope="col" data-sort-key="${key}"${key === 'cost' ? ' aria-sort="descending"' : ''}><button type="button" aria-label="${key.startsWith('ga') ? 'GA ' : ''}${label} 정렬">${label}</button></th>`
).join(''));

function nextReportSort(sort, key) {
  return { key, direction: sort.key === key && sort.direction === 'desc' ? 'asc' : 'desc' };
}

const reportSortText = new Intl.Collator('ko', { numeric: true });

function reportTableColumns(rows, includeCell = cell => !cell.hidden) {
  const spans = [];
  return [...rows].map((row, rowIndex) => {
    const columns = spans.map(span => span?.end > rowIndex ? span.cell : undefined);
    let column = 0;
    for (const cell of [...row.cells].filter(includeCell)) {
      while (columns[column]) column++;
      for (let offset = 0; offset < cell.colSpan; offset++) {
        columns[column] = cell;
        spans[column] = { cell, end: rowIndex + cell.rowSpan };
        column++;
      }
    }
    return columns;
  });
}

function reportSortValue(cell) {
  const text = (cell?.dataset.sortValue ?? (cell?.querySelector('strong, .daily-achievement') ?? cell)?.textContent ?? '').trim();
  if (!text || /^(?:[-–—]|N\/A)$/i.test(text)) return null;
  const date = /^(\d{2}|\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/.exec(text);
  if (date) {
    const [, year, month, day] = date;
    return (Number(year) + (year.length === 2 ? 2000 : 0)) * 10000 + Number(month) * 100 + Number(day);
  }
  const numeric = text.replace(/[₩,\s]/g, '').replace(/^[−–]/, '-').replace(/(?:%p?|원|건|명|회)$/, '');
  return /^[-+]?\d+(?:\.\d+)?$/.test(numeric) ? Number(numeric) : text;
}

function compareReportValues(a, b, direction) {
  if (a == null || b == null) return Number(a == null) - Number(b == null);
  const difference = typeof a === 'number' && typeof b === 'number' ? a - b : reportSortText.compare(String(a), String(b));
  return direction === 'asc' ? difference : -difference;
}

function sortReportTableBody(body, column, direction) {
  const rows = [...body.rows];
  const grid = reportTableColumns(rows);
  if (rows.some(row => [...row.cells].some(cell => cell.rowSpan > 1))) {
    // A merged label must follow every detail row when those rows move apart.
    rows.forEach((row, index) => {
      const cells = [...new Set(grid[index].filter(Boolean))].map(cell => {
        const ownCell = cell.parentElement === row ? cell : cell.cloneNode(true);
        ownCell.rowSpan = 1;
        return ownCell;
      });
      row.replaceChildren(...cells);
    });
  }
  let entries = [];
  const ordered = [];
  const flush = () => {
    if (!entries.length) return;
    entries.sort(({ value: a }, { value: b }) => compareReportValues(a, b, direction));
    ordered.push(...entries.flatMap(entry => entry.rows));
    entries = [];
  };
  for (const [index, row] of rows.entries()) {
    if (row.matches('.media-history-row') && entries.length) {
      entries.at(-1).rows.push(row);
    } else if (row.matches('.mkt-kpi-total, .mkt-grand-total, .media-total-row, .media-weekly-total, .daily-period-total, .ga-session-total, .media-history-row')
      || row.querySelector('.empty-state')) {
      flush();
      ordered.push(row);
    } else {
      entries.push({ value: reportSortValue(grid[index][column]), rows: [row] });
    }
  }
  flush();
  if (ordered.some((row, index) => row !== rows[index])) body.append(...ordered);
  for (const [index, row] of ordered.entries()) {
    if (!row.matches('.media-result-row.media-drilldown-row')) continue;
    const previous = ordered[index - 1];
    row.classList.toggle('attribute-group-start', previous?.dataset.kpi !== row.dataset.kpi
      || previous?.dataset.business !== row.dataset.business);
  }
}

function enableReportTableSorting(table) {
  let sort;
  const headerKey = header => `${header.parentElement.rowIndex}:${header.cellIndex}:${header.textContent}`;
  const headersByColumn = () => reportTableColumns(table.tHead.rows,
    cell => !cell.hidden && getComputedStyle(cell).display !== 'none').at(-1) ?? [];
  const refresh = () => {
    const headers = headersByColumn();
    for (const header of new Set(headers.filter(Boolean))) {
      if (header.colSpan !== 1 || header.scope === 'colgroup') continue;
      if (!header.querySelector('.report-sort-trigger')) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'report-sort-trigger';
        button.append(...header.childNodes);
        header.append(button);
      }
      if (sort?.key === headerKey(header)) header.setAttribute('aria-sort', sort.direction === 'asc' ? 'ascending' : 'descending');
      else header.removeAttribute('aria-sort');
    }
    const column = sort ? headers.findIndex(header => header && headerKey(header) === sort.key) : -1;
    if (column >= 0) [...table.tBodies].forEach(body => sortReportTableBody(body, column, sort.direction));
    observer.takeRecords();
  };
  const observer = new MutationObserver(refresh);
  observer.observe(table.tHead, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'colspan', 'rowspan'] });
  for (const body of table.tBodies) observer.observe(body, { childList: true });
  table.tHead.addEventListener('click', event => {
    const header = event.target.closest('.report-sort-trigger')?.closest('th');
    if (!header) return;
    const key = headerKey(header);
    sort = nextReportSort(sort ?? {}, key);
    refresh();
  });
  refresh();
}

creativePerformanceHeader.addEventListener('click', event => {
  const key = event.target.closest('th[data-sort-key] button')?.closest('th').dataset.sortKey;
  if (!key) return;
  creativePerformanceSort = nextReportSort(creativePerformanceSort, key);
  renderCreativePerformanceRows();
});

function renderCreativePerformanceRows() {
  const { key, direction } = creativePerformanceSort;
  creativePerformanceHeader.querySelectorAll('[data-sort-key]').forEach(header => {
    if (header.dataset.sortKey === key) header.setAttribute('aria-sort', direction === 'asc' ? 'ascending' : 'descending');
    else header.removeAttribute('aria-sort');
  });
  const rows = creativePerformanceRows.toSorted((a, b) => compareReportValues(a[key], b[key], direction));
  creativePerformanceBody.innerHTML = rows.map(row => {
    const name = escapeHtml(row.adName || '광고이름 없음');
    const image = row.imageUrl
      ? `<button type="button" class="sales-creative-image" aria-label="${name} 이미지 새 창으로 열기"><img src="${escapeHtml(row.imageUrl)}" alt="${name}" loading="lazy" width="34" height="46"></button>`
      : '<span class="sales-creative-image-missing">미매칭</span>';
    const start = escapeHtml(row.startDate);
    const end = escapeHtml(row.endDate);
    const period = start === end ? start : `${start}–${end}`;
    const cells = creativePerformanceMetrics.map(([metric, , digits]) => `<td>${formatMediaValue(row[metric], digits)}</td>`).join('');
    return `<tr><td>${image}</td><td>${escapeHtml(row.campaign)}</td><th scope="row">${name}<small>${escapeHtml(row.tab === '유튜브' ? '구글 유튜브' : row.tab)}</small></th><td>${period}</td>${cells}</tr>`;
  }).join('');
}

async function loadCreativePerformance() {
  const requestId = ++creativePerformanceRequestId;
  const panel = document.querySelector('#campaign-creative-performance');
  const status = document.querySelector('#campaign-creative-status');
  const title = document.querySelector('#campaign-creative-title');
  const source = document.querySelector('#campaign-creative-source');
  const campaign = document.querySelector('#campaign-select').value;
  const isCurrent = () => requestId === creativePerformanceRequestId && activeCampaignTab() === 'creative'
    && !isTestReport() && document.querySelector('#campaign-select').value === campaign;
  panel.hidden = isTestReport();
  if (panel.hidden) return;
  title.textContent = campaign === 'all' ? '소재별 성과' : campaign + ' 소재별 성과';
  source.hidden = true;
  creativePerformanceRows = [];
  creativePerformanceBody.replaceChildren();
  if (campaign === 'all') {
    status.textContent = '소재를 확인할 캠페인을 선택해 주세요.';
    return;
  }
  status.textContent = '소재 성과를 불러오는 중…';
  const finishLoading = beginReportLoad('creative-performance', 1);
  try {
    const params = campaignFilterParams();
    params.set('start', appliedMediaPeriod.start);
    params.set('end', appliedMediaPeriod.end);
    const data = await finishLoading.track(fetchReportData('/api/campaign-creative-performance?' + params, '소재 성과를 불러오지 못했습니다.'));
    if (!isCurrent()) return;
    const rows = data.rows;
    if (data.sourceUrl) {
      source.replaceChildren(...(data.sources ?? [{ label: '게재보고서', url: data.sourceUrl }]).map(({ label, url }) => {
        const link = document.createElement('a');
        link.className = 'campaign-source-note';
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = label;
        return link;
      }));
      source.hidden = false;
    }
    const matched = rows.filter(row => row.imageUrl).length;
    status.textContent = rows.length ? `${rows.length}개 소재 · 이미지 연결 ${matched}개 · 메타 및 구글 유튜브 영상 실적` : data.sourceUrl ? '선택한 필터의 메타·유튜브 영상 소재 실적이 없습니다.' : '선택한 캠페인에 연결된 게재보고가 없습니다.';
    creativePerformanceRows = rows;
    renderCreativePerformanceRows();
  } catch (error) {
    if (isCurrent()) status.textContent = error.message || '소재 성과를 불러오지 못했습니다.';
  } finally {
    finishLoading();
  }
}

async function loadCampaignCreatives() {
  const campaign = document.querySelector('#campaign-select').value;
  const requestId = ++campaignCreativeRequestId;
  const testMode = isTestReport();
  const periodStart = startDate.value;
  const periodEnd = endDate.value;
  const media = new Set(selectedCampaignMedia);
  const isCurrent = () => requestId === campaignCreativeRequestId && testMode === isTestReport()
    && document.querySelector('#campaign-select').value === campaign && activeCampaignTab() === 'creative';
  const library = document.querySelector('#creative-library');
  const count = document.querySelector('#creative-count');
  document.querySelector('#creative-upload-message').textContent = '';
  if (!updateCreativeUploadState()) {
    creativeLabelHistory = [];
    currentCampaignCreatives = [];
    count.textContent = '0개 소재';
    library.innerHTML = '<p class="empty-state">상단 필터에서 캠페인을 선택해 주세요.</p>';
    return;
  }
  creativeLabelHistory = [];
  library.innerHTML = '<p class="empty-state">등록 소재를 불러오는 중…</p>';
  const finishLoading = beginReportLoad('creative-library');
  try {
    const response = await fetch(`/api/campaign-creatives?${new URLSearchParams({ campaign })}`, { headers: { Accept: 'application/json' } });
    const result = await readJsonResponse(response);
    if (!response.ok) throw new Error(result.error || '등록 소재를 불러오지 못했습니다.');
    if (!isCurrent()) return;
    const allCreatives = result.creatives ?? [];
    const creatives = testMode ? allCreatives : allCreatives.filter(creative => {
      if (!media.has(creative.media) || !Number.isFinite(Date.parse(creative.uploadedAt))) return false;
      const date = creativeKstDate.format(new Date(creative.uploadedAt));
      return date >= periodStart && date <= periodEnd;
    });
    currentCampaignCreatives = creatives;
    creativeLabelHistory = [...new Set(allCreatives.map(creative => creative.label).filter(Boolean))].sort((left, right) => left.localeCompare(right, 'ko-KR'));
    const groupMap = new Map();
    creatives.forEach(creative => {
      const creativeType = creative.creativeType || '미분류';
      const key = `${creative.media}\u0000${creative.label}\u0000${creativeType}`;
      if (!groupMap.has(key)) groupMap.set(key, { media: creative.media, label: creative.label, creativeType, items: [] });
      groupMap.get(key).items.push(creative);
    });
    const groups = [...groupMap.values()].sort((left, right) => left.media.localeCompare(right.media, 'ko-KR') || left.label.localeCompare(right.label, 'ko-KR') || left.creativeType.localeCompare(right.creativeType, 'ko-KR'));
    const mediaGroups = [...new Set(groups.map(group => group.media))];
    count.textContent = `${groups.length}개 소재 그룹 · ${creatives.length}개 이미지`;
    library.innerHTML = groups.length ? mediaGroups.map(media => {
      const mediaItems = groups.filter(group => group.media === media);
      const imageCount = mediaItems.reduce((sum, group) => sum + group.items.length, 0);
      const cards = mediaItems.map(group => {
        const cover = group.items[0];
        return `<button type="button" class="creative-card creative-label-card" data-creative-media="${escapeHtml(group.media)}" data-creative-label="${escapeHtml(group.label)}" data-creative-type="${escapeHtml(group.creativeType)}"><div class="creative-image"><img src="${escapeHtml(cover.imageUrl)}" alt="${escapeHtml(group.creativeType)} ${escapeHtml(group.label)}" loading="lazy"><b>${group.items.length}장</b></div><div class="creative-card-body"><h3>${escapeHtml(group.creativeType)} ${escapeHtml(group.label)}</h3><p>클릭하여 등록 소재 보기</p></div></button>`;
      }).join('');
      return `<section class="creative-media-group"><header><h3>${escapeHtml(media)}</h3><span>${mediaItems.length}개 그룹 · ${imageCount}개 이미지</span></header><div class="creative-media-grid">${cards}</div></section>`;
    }).join('') : '<p class="empty-state">이 캠페인에 등록된 소재가 없습니다.</p>';
  } catch (error) {
    if (!isCurrent()) return;
    currentCampaignCreatives = [];
    count.textContent = '조회 실패';
    library.innerHTML = `<p class="empty-state">${escapeHtml(error.message)}</p>`;
  } finally {
    finishLoading();
  }
}

function renderCreativeGallery(media, label, creativeType) {
  const items = currentCampaignCreatives.filter(creative => creative.media === media && creative.label === label && (creative.creativeType || '미분류') === creativeType);
  document.querySelector('#creative-gallery-title').textContent = `${creativeType} ${label}`;
  document.querySelector('#creative-gallery-subtitle').textContent = `${media} · ${items.length}개 이미지 · 원하는 소재를 개별 삭제할 수 있습니다.`;
  document.querySelector('#creative-gallery-message').textContent = '';
  document.querySelector('#creative-gallery').innerHTML = items.map(creative => `<article class="creative-gallery-card" role="button" tabindex="0" data-edit-creative="${escapeHtml(creative.id)}" aria-label="${escapeHtml(creative.label)} 소재 정보 수정"><div><img src="${escapeHtml(creative.imageUrl)}" alt="${escapeHtml(creative.label)}" loading="lazy"></div><footer><span>${escapeHtml(creative.media)} · ${escapeHtml(creative.creativeType || '미분류')}</span><small>클릭하여 수정 · ${escapeHtml(new Date(creative.uploadedAt).toLocaleString('ko-KR'))}</small><button type="button" data-delete-creative="${escapeHtml(creative.id)}">삭제</button></footer></article>`).join('');
  return items.length;
}

function openCreativeGallery(media, label, creativeType) {
  if (!renderCreativeGallery(media, label, creativeType)) return;
  const dialog = document.querySelector('#creative-gallery-dialog');
  dialog.dataset.media = media;
  dialog.dataset.label = label;
  dialog.dataset.creativeType = creativeType;
  dialog.showModal();
}

async function deleteCampaignCreative(id) {
  const creative = currentCampaignCreatives.find(item => item.id === id);
  if (!creative || !window.confirm(`‘${creative.label}’ 소재 이미지 1개를 삭제하시겠습니까?`)) return;
  const message = document.querySelector('#creative-gallery-message');
  const button = document.querySelector(`[data-delete-creative="${CSS.escape(id)}"]`);
  if (button) { button.disabled = true; button.textContent = '삭제 중…'; }
  message.textContent = '';
  try {
    const response = await fetch(`/api/campaign-creatives?${new URLSearchParams({ campaign: creative.campaign, id })}`, { method: 'DELETE', headers: { Accept: 'application/json' } });
    const result = await readJsonResponse(response);
    if (!response.ok) throw new Error(result.error || '소재를 삭제하지 못했습니다.');
    const label = creative.label;
    const creativeType = creative.creativeType || '미분류';
    const media = creative.media;
    await loadCampaignCreatives();
    if (renderCreativeGallery(media, label, creativeType)) {
      document.querySelector('#creative-gallery-dialog').dataset.media = media;
      document.querySelector('#creative-gallery-dialog').dataset.label = label;
      document.querySelector('#creative-gallery-dialog').dataset.creativeType = creativeType;
    }
    else document.querySelector('#creative-gallery-dialog').close();
  } catch (error) {
    message.textContent = error.message;
    if (button) { button.disabled = false; button.textContent = '삭제'; }
  }
}

function openCreativeEditor(id) {
  const creative = currentCampaignCreatives.find(item => item.id === id);
  if (!creative) return;
  const mediaSelect = document.querySelector('#creative-edit-media');
  const mediaOptions = creativeMediaOptions(creative.campaign);
  mediaSelect.replaceChildren(...mediaOptions.map(media => {
    const option = document.createElement('option');
    option.value = media;
    option.textContent = media;
    return option;
  }));
  if (!mediaOptions.includes(creative.media)) {
    const option = document.createElement('option');
    option.value = creative.media;
    option.textContent = creative.media;
    mediaSelect.prepend(option);
  }
  mediaSelect.value = creative.media;
  document.querySelector('#creative-edit-id').value = creative.id;
  document.querySelector('#creative-edit-label').value = creative.label;
  document.querySelector('#creative-edit-image').src = creative.imageUrl;
  document.querySelectorAll('input[name="edit-creative-type"]').forEach(input => { input.checked = input.value === creative.creativeType; });
  document.querySelector('#creative-edit-message').textContent = creative.creativeType ? '' : '기존 소재 유형이 미분류입니다. 영상 또는 배너를 선택해 주세요.';
  document.querySelector('#creative-edit-dialog').showModal();
}

async function saveCreativeEdit(event) {
  event.preventDefault();
  const id = document.querySelector('#creative-edit-id').value;
  const creative = currentCampaignCreatives.find(item => item.id === id);
  if (!creative) return;
  const media = document.querySelector('#creative-edit-media').value;
  const label = document.querySelector('#creative-edit-label').value.trim();
  const creativeType = document.querySelector('input[name="edit-creative-type"]:checked')?.value || '';
  const message = document.querySelector('#creative-edit-message');
  const submit = document.querySelector('#creative-edit-submit');
  if (!media || !label || !creativeType) { message.textContent = '매체, 소재 라벨, 소재 유형을 모두 입력해 주세요.'; return; }
  submit.disabled = true;
  submit.textContent = '저장 중…';
  message.textContent = '';
  const previousMedia = creative.media;
  const previousLabel = creative.label;
  const previousType = creative.creativeType || '미분류';
  try {
    const response = await fetch('/api/campaign-creatives', { method: 'PATCH', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ id, campaign: creative.campaign, media, label, creativeType }) });
    const result = await readJsonResponse(response);
    if (!response.ok) throw new Error(result.error || '소재 정보를 수정하지 못했습니다.');
    document.querySelector('#creative-edit-dialog').close();
    await loadCampaignCreatives();
    if (renderCreativeGallery(previousMedia, previousLabel, previousType)) {
      document.querySelector('#creative-gallery-dialog').dataset.media = previousMedia;
      document.querySelector('#creative-gallery-dialog').dataset.label = previousLabel;
      document.querySelector('#creative-gallery-dialog').dataset.creativeType = previousType;
    } else document.querySelector('#creative-gallery-dialog').close();
  } catch (error) {
    message.textContent = error.message;
  } finally {
    submit.disabled = false;
    submit.textContent = '수정 내용 저장';
  }
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('이미지 파일을 읽지 못했습니다.'));
    reader.readAsDataURL(file);
  });
}

async function uploadCampaignCreative(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const campaign = document.querySelector('#campaign-select').value;
  const media = document.querySelector('#creative-media').value.trim();
  const label = document.querySelector('#creative-label').value.trim();
  const creativeType = document.querySelector('input[name="creative-type"]:checked')?.value || '';
  const files = [...document.querySelector('#creative-file').files];
  const message = document.querySelector('#creative-upload-message');
  const submit = document.querySelector('#creative-upload-submit');
  if (!campaign || campaign === 'all') { message.textContent = '상단에서 캠페인을 먼저 선택해 주세요.'; return; }
  if (!media || !label || !creativeType || !files.length) { message.textContent = '매체, 소재 라벨, 소재 유형, 이미지를 모두 입력해 주세요.'; return; }
  const oversizedFile = files.find(file => file.size > 8 * 1024 * 1024);
  if (oversizedFile) { message.textContent = `‘${oversizedFile.name}’ 파일이 8MB를 초과합니다.`; return; }
  submit.disabled = true;
  submit.textContent = `0/${files.length} 업로드 중…`;
  message.textContent = '';
  let uploadedCount = 0;
  try {
    for (const file of files) {
      const imageData = await fileToDataUrl(file);
      const response = await fetch('/api/campaign-creatives', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ campaign, media, label, creativeType, imageData }) });
      const result = await readJsonResponse(response);
      if (!response.ok) throw new Error(result.error || `‘${file.name}’ 파일을 업로드하지 못했습니다.`);
      uploadedCount += 1;
      submit.textContent = `${uploadedCount}/${files.length} 업로드 중…`;
    }
    form.reset();
    document.querySelector('#creative-file-name').textContent = '이미지 선택 또는 Ctrl+V로 붙여넣기';
    await loadCampaignCreatives();
    document.querySelector('#creative-upload-dialog').close();
  } catch (error) {
    if (uploadedCount) await loadCampaignCreatives();
    message.textContent = uploadedCount ? `${uploadedCount}개 등록 후 오류가 발생했습니다. ${error.message}` : error.message;
  } finally {
    submit.disabled = false;
    submit.textContent = '소재 일괄 업로드';
  }
}

async function loadCampaignMediaMix() {
  const head = document.querySelector('#campaign-mix-head');
  const body = document.querySelector('#campaign-mix-body');
  const requestId = ++campaignMixRequestId;
  head.innerHTML = '';
  body.innerHTML = '<tr><td class="empty-state">미디어믹스를 불러오는 중…</td></tr>';
  const campaignPeriod = appliedMediaPeriod?.preset === 'campaign' ? appliedMediaPeriod : null;
  const finishLoading = beginReportLoad('media-mix');
  try {
    const params = campaignFilterParams();
    const reference = appliedMediaPeriod?.end || endDate.value;
    if (reference && !isTestReport()) params.set('end', reference);
    const response = await fetch(`/api/campaign-media-mix?${params}`, { headers: { Accept: 'application/json' } });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '미디어믹스를 불러오지 못했습니다.');
    if (requestId !== campaignMixRequestId) return;
    const headers = result.headers ?? [];
    let rows = result.rows ?? [];
    if (campaignPeriod) {
      const startColumn = headers.indexOf('시작 일');
      const endColumn = headers.indexOf('종료 일');
      rows = rows.filter(row => {
        const start = getOperationDate(row[startColumn], campaignPeriod.end);
        const end = getOperationDate(row[endColumn], start ?? campaignPeriod.end);
        const operationEnd = start && end && end < start
          ? getOperationDate(row[endColumn], `${Number(start.slice(0, 4)) + 1}${start.slice(4)}`)
          : end;
        return (!start || start <= campaignPeriod.end) && (!operationEnd || operationEnd >= campaignPeriod.start);
      });
    }
    const kpiIndex = headers.indexOf('KPI');
    const kpiClass = value => ({ '도달': 'reach', '조회': 'view', '트래픽': 'traffic', '전환': 'conversion' })[value] ?? 'other';
    const mergeHeaders = ['사업부', 'KPI', 'Media - AD Type', '소재', 'Type'];
    const mergeIndices = mergeHeaders.map(header => headers.indexOf(header)).filter(index => index >= 0);
    const mergedCells = new Map();
    mergeIndices.forEach((columnIndex, level) => {
      const sameGroup = (left, right) => mergeIndices.slice(0, level + 1).every(index => (rows[left]?.[index] ?? '') === (rows[right]?.[index] ?? ''));
      for (let rowIndex = 0; rowIndex < rows.length;) {
        let endIndex = rowIndex + 1;
        while (endIndex < rows.length && sameGroup(rowIndex, endIndex)) endIndex += 1;
        mergedCells.set(`${rowIndex}:${columnIndex}`, endIndex - rowIndex);
        for (let hiddenIndex = rowIndex + 1; hiddenIndex < endIndex; hiddenIndex += 1) mergedCells.set(`${hiddenIndex}:${columnIndex}`, 0);
        rowIndex = endIndex;
      }
    });
    head.innerHTML = `<tr>${headers.map(header => `<th>${escapeHtml(header || '-')}</th>`).join('')}</tr>`;
    body.innerHTML = rows.length
      ? rows.map((row, rowIndex) => {
        const startsKpi = rowIndex === 0 || row[kpiIndex] !== rows[rowIndex - 1]?.[kpiIndex];
        return `<tr class="mix-kpi-${kpiClass(row[kpiIndex])}${startsKpi ? ' mix-kpi-start' : ''}">${headers.map((_, columnIndex) => {
        const rowspan = mergedCells.get(`${rowIndex}:${columnIndex}`);
        if (rowspan === 0) return '';
        const merged = rowspan > 1;
        return `<td class="mix-column-${columnIndex + 1}${merged ? ' mix-merged-cell' : ''}"${merged ? ` rowspan="${rowspan}"` : ''}>${escapeHtml(row[columnIndex] || '-')}</td>`;
      }).join('')}</tr>`;
      }).join('')
      : `<tr><td colspan="${Math.max(headers.length, 1)}" class="empty-state">선택한 캠페인의 미디어믹스 데이터가 없습니다.</td></tr>`;
  } catch (error) {
    if (requestId !== campaignMixRequestId) return;
    body.innerHTML = `<tr><td class="empty-state">${escapeHtml(error.message)}</td></tr>`;
  } finally {
    finishLoading();
  }
}

let campaignOptionsRequestId = 0;
let campaignOptionsMode;
let selectedCampaign = 'all';

function campaignChoicesFor(business) {
  if (isTestReport() || business === 'all') return campaignList;
  const available = new Set(campaignFilterRows.filter(row => row.business === business).map(row => row.campaign));
  return campaignList.filter(campaign => available.has(campaign));
}

function setCampaignChoices(selected) {
  const select = document.querySelector('#campaign-select');
  const campaigns = campaignChoicesFor(document.querySelector('#campaign-business').value);
  select.replaceChildren(new Option('전체 캠페인', 'all'), ...campaigns.map(campaign => new Option(campaign, campaign)));
  selectedCampaign = campaigns.includes(selected) ? selected : 'all';
  select.value = selectedCampaign;
}

async function loadCampaignOptions() {
  const requestId = ++campaignOptionsRequestId;
  ++campaignMetricRequestId;
  ++campaignMediaTableRequestId;
  const testMode = isTestReport();
  const optionsKey = campaignOptionsKey();
  const select = document.querySelector('#campaign-select');
  const stillActive = () => requestId === campaignOptionsRequestId && isCampaignReport() && optionsKey === campaignOptionsKey();
  campaignOptionsMode = undefined;
  select.disabled = true;
  document.querySelector('#selected-campaign-period').disabled = true;
  select.setAttribute('aria-busy', 'true');
  select.replaceChildren(new Option(selectedCampaign === 'all' ? '전체 캠페인' : selectedCampaign, selectedCampaign));
  const finishLoading = beginReportLoad('campaign-options');
  try {
    const endpoint = testMode ? '/api/test-report-campaigns' : '/api/campaigns?' + new URLSearchParams({
      brand: campaignBrand(), mix: optionsKey === 'BK-mix' ? '1' : '0',
    });
    const response = await fetch(endpoint, { headers: { Accept: 'application/json' } });
    const result = await readJsonResponse(response);
    if (!stillActive()) return;
    if (!response.ok) throw new Error(result.error || '캠페인 목록을 불러오지 못했습니다.');
    select.disabled = false;
    select.removeAttribute('title');
    renderCampaignSourceStatus(result.skippedTabs);
    campaignList = result.campaigns;
    campaignFilterRows = result.filterRows ?? [];
    legacyCampaignMediaOptions = result.mediaAdTypes ?? [];
    setCampaignChoices(selectedCampaign);
    campaignOptionsMode = optionsKey;
    updateCampaignDrilldown('campaign');
    if (dailyReportBrands.has(window.location.hash)) updateDailyBoard();
    showCampaignTab(document.querySelector('[data-report-tab].active')?.dataset.reportTab || 'summary');
  } catch (error) {
    if (!stillActive()) return;
    select.innerHTML = '<option value="all">캠페인 조회 실패</option>';
    select.disabled = true;
    select.title = error.message;
    if (testMode) {
      renderCampaignReport();
      if (document.querySelector('[data-report-tab="media"]').classList.contains('active')) loadCampaignMediaTable();
    }
  } finally {
    if (requestId === campaignOptionsRequestId) select.removeAttribute('aria-busy');
    finishLoading();
  }
}

function applyMediaProgressColors() {
  const gapMetrics = {
    4: { unit: 'number', factor: 120 }, 5: { unit: 'number', factor: 10 }, 6: { unit: 'number', factor: 1 },
    7: { unit: 'point', factor: .03 }, 8: { unit: 'point', factor: .12 }, 11: { unit: 'number', factor: 250 },
    12: { unit: 'point', factor: .025 }, 13: { unit: 'point', factor: 1.8 },
  };
  document.querySelectorAll('.media-progress-row').forEach(row => {
    const rowLabel = row.querySelector('td:first-child span');
    if (rowLabel) rowLabel.textContent = '진척률 / GAP';
    const cells = [...row.querySelectorAll('td')].slice(1);
    cells.forEach(cell => { if (!cell.dataset.progress) cell.dataset.progress = cell.textContent.match(/[\d.]+/)?.[0] || '0'; });
    const costProgress = Number(cells[0]?.dataset.progress);
    cells.forEach((cell, index) => {
      cell.classList.remove('progress-high', 'progress-low', 'progress-neutral');
      const progress = Number(cell.dataset.progress);
      const gap = progress - costProgress;
      const state = index === 0 || Math.abs(gap) <= 5 ? 'progress-neutral' : gap > 5 ? 'progress-high' : 'progress-low';
      cell.classList.add(state);
      cell.title = index === 0 ? '광고비 진척률 기준' : `광고비 진척률 대비 ${gap >= 0 ? '+' : ''}${gap.toFixed(1)}%p`;
      if (gapMetrics[index]) {
        const targetGap = (progress - 100) * gapMetrics[index].factor;
        const sign = targetGap > 0 ? '+' : targetGap < 0 ? '−' : '';
        const value = gapMetrics[index].unit === 'point' ? `${Math.abs(targetGap).toFixed(2)}%p` : number.format(Math.round(Math.abs(targetGap)));
        cell.textContent = `${sign}${value}`;
        cell.setAttribute('aria-label', `목표 대비 차이 ${sign}${value}`);
      }
    });
  });
}

function bindChartTooltip() {
  const chart = document.querySelector('#trend-chart');
  const tooltip = chart.querySelector('.chart-tooltip');
  const show = target => {
    const revenue = Number(target.dataset.revenue);
    const cost = Number(target.dataset.cost);
    const chartRect = chart.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    tooltip.innerHTML = `<strong>${target.dataset.label}</strong><span><i class="revenue"></i>매출 <b>${won.format(revenue * 1000000)}</b></span><span><i class="cost"></i>광고비 <b>${won.format(cost * 1000000)}</b></span>`;
    const center = targetRect.left - chartRect.left + targetRect.width / 2;
    tooltip.style.left = `${Math.min(Math.max(center, 92), chartRect.width - 92)}px`;
    tooltip.classList.add('visible');
  };
  const hide = () => tooltip.classList.remove('visible');
  chart.querySelectorAll('.chart-hit-area').forEach(area => {
    area.addEventListener('mouseenter', () => show(area));
    area.addEventListener('mouseleave', hide);
    area.addEventListener('focus', () => show(area));
    area.addEventListener('blur', hide);
  });
}

const periodTrigger = document.querySelector('#period-trigger');
const periodPicker = document.querySelector('#period-picker');
const startDate = document.querySelector('#start-date');
const endDate = document.querySelector('#end-date');
const periodSummary = document.querySelector('#period-summary');
const periodDates = document.querySelector('#period-dates');
const campaignCompareStart = document.querySelector('#campaign-comparison-start');
const campaignCompareEnd = document.querySelector('#campaign-comparison-end');
const campaignPeriodError = document.querySelector('#campaign-period-error');
const campaignReportStateKey = 'marketing-dashboard:campaign-report-state';
const readCampaignReportTab = () => {
  try { return JSON.parse(window.localStorage.getItem(campaignReportStateKey))?.tab; }
  catch { return undefined; }
};
const saveCampaignReportTab = tab => {
  try { window.localStorage.setItem(campaignReportStateKey, JSON.stringify({ tab })); } catch {}
};
const campaignBrandSelect = document.querySelector('#campaign-brand');
const gaBusinessSelect = document.querySelector('#ga-business');
const gaReportBrand = 'BY';
const gaCampaign = document.querySelector('#ga-campaign');
function gaSelection() {
  return {brand:gaReportBrand, business:gaBusinessSelect.value, campaign:gaCampaign.value};
}
function updateGaCampaigns() {
  const previous = gaCampaign.value;
  const names = gaCampaignNames(gaReportBrand);
  gaCampaign.replaceChildren(new Option('전체 캠페인','all'), ...names.map(name=>new Option(name,name)));
  gaCampaign.value = names.includes(previous) ? previous : 'all';
  gaCampaign.disabled = !names.length;
}
updateGaCampaigns();
let selectedPreset = 'yesterday';
let customCampaignComparison = false;
let campaignPeriodDraft;
const campaignPeriodPreset = document.querySelector('#selected-campaign-period');
const periodLabels = {
  yesterday: '어제', 7: '지난 7일', 30: '지난 30일', 90: '지난 90일',
  'this-month': '이번 달', 'last-month': '지난 달', campaign: '선택 캠페인', custom: '선택 기간',
};

const toInputDate = date => {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
};
const addDays = (date, amount) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + amount);
const formatDate = value => new Intl.DateTimeFormat('ko-KR', { month: '2-digit', day: '2-digit' }).format(new Date(`${value}T00:00:00`));
const kstDateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: 'numeric', day: 'numeric',
});

function getKoreanToday() {
  const parts = kstDateFormatter.formatToParts(new Date());
  const { year, month, day } = Object.fromEntries(parts.map(({ type, value }) => [type, Number(value)]));
  return new Date(year, month - 1, day);
}

function setDateRange(preset) {
  const today = getKoreanToday();
  const yesterday = addDays(today, -1);
  let start = yesterday;
  let end = yesterday;
  if (['7', '30', '90'].includes(preset)) start = addDays(today, -Number(preset));
  if (preset === 'this-month') { start = new Date(today.getFullYear(), today.getMonth(), 1); end = yesterday; }
  if (preset === 'last-month') { start = new Date(today.getFullYear(), today.getMonth() - 1, 1); end = new Date(today.getFullYear(), today.getMonth(), 0); }
  startDate.value = toInputDate(start);
  endDate.value = toInputDate(end);
}

function selectedCampaignDateRange() {
  const campaign = document.querySelector('#campaign-select');
  if (campaign.disabled) return null;
  return getSelectedCampaignPeriod(campaignFilterRows, {
    campaign: campaign.value,
    business: document.querySelector('#campaign-business').value,
    yesterday: toInputDate(addDays(getKoreanToday(), -1)),
  });
}

function setPeriodInputs({ start, end }) {
  startDate.value = start;
  endDate.value = end;
}

function updatePeriodLabel(hash = window.location.hash) {
  const preset = isGaReport(hash) && selectedPreset === 'campaign' ? 'custom' : selectedPreset;
  periodSummary.textContent = periodLabels[preset];
  periodDates.textContent = `${formatDate(startDate.value)} – ${formatDate(endDate.value)}`;
  document.querySelectorAll('[data-period]').forEach(button => button.classList.toggle('active', button.dataset.period === preset));
}

function rememberCampaignPeriod() {
  appliedMediaPeriod = { start: startDate.value, end: endDate.value, preset: selectedPreset };
  if (validDateRange(campaignCompareStart.value, campaignCompareEnd.value)) {
    appliedCampaignComparison = { start: campaignCompareStart.value, end: campaignCompareEnd.value };
  }
  mediaReportPeriodMode = null;
}

function syncSelectedCampaignPeriod() {
  if (campaignPeriodDraft) closePeriodPicker();
  const range = selectedCampaignDateRange();
  campaignPeriodPreset.disabled = !range;
  if (selectedPreset !== 'campaign') return;
  if (!range) {
    selectedPreset = 'yesterday';
    setDateRange(selectedPreset);
  } else {
    if (appliedMediaPeriod?.start === range.start && appliedMediaPeriod.end === range.end) return;
    setPeriodInputs(range);
  }
  updateCampaignComparisonDefault();
  rememberCampaignPeriod();
  updatePeriodLabel();
}

function closePeriodPicker() {
  periodPicker.hidden = true;
  periodTrigger.setAttribute('aria-expanded', 'false');
  campaignPeriodError.hidden = true;
  if (campaignPeriodDraft) {
    [startDate.value, endDate.value, campaignCompareStart.value, campaignCompareEnd.value, selectedPreset, customCampaignComparison] = campaignPeriodDraft;
    campaignPeriodDraft = undefined;
    updatePeriodLabel();
  }
}

function validDateRange(start, end) {
  return /^\d{4}-\d{2}-\d{2}$/.test(start) && /^\d{4}-\d{2}-\d{2}$/.test(end) && start <= end;
}

function updateCampaignComparisonDefault() {
  if (customCampaignComparison || !validDateRange(startDate.value, endDate.value)) return;
  const range = getComparisonDateRange(startDate.value, endDate.value, 'previous-weekday');
  campaignCompareStart.value = range.start;
  campaignCompareEnd.value = range.end;
}

const calculateMediaProductMetrics = row => ({
  ...row,
  cpm: row.impressions ? row.cost / row.impressions * 1000 : 0,
  cpc: row.clicks ? row.cost / row.clicks : 0,
  cpv: row.views ? row.cost / row.views : 0,
  ctr: row.impressions ? row.clicks / row.impressions * 100 : 0,
  cpo: mediaRatio(row.cost, row.purchases),
  cvr: mediaRatio(row.purchases, row.clicks, 100),
  roas: mediaRatio(row.revenue, row.cost, 100),
});

async function renderMediaProductReport() {
  const requestId = ++mediaProductRequestId;
  const kpis = document.querySelector('#media-product-kpis');
  const ranking = document.querySelector('#media-product-ranking');
  const tableBody = document.querySelector('#media-product-table-body');
  kpis.innerHTML = '<p class="empty-state">성과 데이터를 불러오는 중…</p>';
  ranking.innerHTML = '<p class="empty-state">데이터를 불러오는 중…</p>';
  tableBody.innerHTML = '<tr><td colspan="14" class="empty-state">데이터를 불러오는 중…</td></tr>';
  const query = (start, end) => new URLSearchParams({ business: activeMediaProductBusiness, start, end });
  const finishLoading = beginReportLoad('media-product', 1);
  try {
    const currentData = await finishLoading.track(fetchReportData(`/api/media-product-report?${query(startDate.value, endDate.value)}`, '현재 기간 데이터를 불러오지 못했습니다.'));
    if (requestId !== mediaProductRequestId) return;
    const mediaMatches = media => activeMediaProductMedia === 'all'
      || (activeMediaProductMedia === 'naver-sa' && media === '네이버 SA')
      || (activeMediaProductMedia === 'naver-gfa' && media === '네이버 GFA')
      || (activeMediaProductMedia === 'meta' && media === '메타')
      || (activeMediaProductMedia === 'google' && media === '구글')
      || (activeMediaProductMedia === 'criteo' && media === '크리테오');
    const metricsForPeriod = ({ rows, gaDaily }) => calculateMediaProductMetrics([...rows, ...gaDaily]
      .filter(row => mediaMatches(row.media)).reduce(addMediaTotals, { ...blankMediaTotals }));
    const totalMetrics = metricsForPeriod(currentData);
    const kpiDefinitions = [
      ['impressions', '노출수'], ['clicks', '클릭수'], ['views', '조회수'], ['cost', '비용'],
      ['purchases', '구매(GA)'], ['revenue', '매출액(GA)'], ['cpm', 'CPM'], ['ctr', 'CTR'],
      ['cpv', 'CPV'], ['cvr', '구매전환율(GA)'], ['cpo', 'CPO'], ['roas', 'ROAS'],
    ];
    const formatKpi = (key, value) => formatMediaValue(value, ['ctr', 'cvr', 'roas'].includes(key) ? (key === 'roas' ? 0 : 2) : undefined);
    kpis.innerHTML = kpiDefinitions.map(([key, label]) => `<article class="campaign-kpi ${key === 'roas' ? 'accent' : ''}"><span>${label}</span><strong>${formatKpi(key, totalMetrics[key])}</strong></article>`).join('');

    const dailyMap = new Map();
    [...currentData.daily, ...currentData.gaDaily].filter(row => mediaMatches(row.media)).forEach(row => {
      if (!dailyMap.has(row.date)) dailyMap.set(row.date, { date: row.date, ...blankMediaTotals });
      addMediaTotals(dailyMap.get(row.date), row);
    });
    const dailyRows = [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date));
    if (!dailyRows.length) ranking.innerHTML = '<p class="empty-state">선택 기간의 데이터가 없습니다.</p>';
    else {
      const width = 980, height = 175, left = 42, right = 24, top = 18, bottom = 28;
      const step = (width - left - right) / dailyRows.length;
      const maxCost = Math.max(...dailyRows.map(row => row.cost), 1) * 1.12;
      const maxRevenue = Math.max(...dailyRows.map(row => row.revenue), 1) * 1.18;
      const revenueLine = dailyRows.map((row, index) => row.revenue == null ? '' : `${index && dailyRows[index - 1].revenue != null ? 'L' : 'M'} ${left + step * index + step / 2} ${top + (height - top - bottom) * (1 - row.revenue / maxRevenue)}`).join(' ');
      const labelEvery = Math.max(1, Math.ceil(dailyRows.length / 10));
      ranking.innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="일자별 광고비와 매출 추이">
        ${[0,1,2,3].map(index => `<line class="daily-grid" x1="${left}" y1="${top + index * ((height - top - bottom) / 3)}" x2="${width-right}" y2="${top + index * ((height - top - bottom) / 3)}"/>`).join('')}
        ${dailyRows.map((row, index) => `<rect class="daily-bar" x="${left + step * index + step * .2}" y="${top + (height-top-bottom)*(1-row.cost/maxCost)}" width="${Math.max(3, step*.6)}" height="${(height-top-bottom)*row.cost/maxCost}" rx="3"><title>${row.date} · 광고비 ${won.format(row.cost)}</title></rect>`).join('')}
        <path class="daily-line" d="${revenueLine}"/>
        ${dailyRows.map((row,index) => row.revenue == null ? '' : `<circle class="daily-point" cx="${left+step*index+step/2}" cy="${top+(height-top-bottom)*(1-row.revenue/maxRevenue)}" r="3"><title>${row.date} · 매출 ${won.format(row.revenue)}</title></circle>`).join('')}
        ${dailyRows.map((row,index) => index % labelEvery === 0 || index === dailyRows.length - 1 ? `<text class="daily-label" x="${left+step*index+step/2}" y="${height-8}" text-anchor="middle">${Number(row.date.slice(5,7))}/${Number(row.date.slice(8,10))}</text>` : '').join('')}
      </svg>`;
    }

    const dailyKeys = ['cost', 'impressions', 'clicks', 'views', 'cpm', 'cpc', 'cpv', 'ctr', 'purchases', 'revenue', 'cpo', 'cvr', 'roas'];
    const dailyCells = row => dailyKeys.map(key => `<td>${formatKpi(key, row[key])}</td>`).join('');
    tableBody.innerHTML = dailyRows.length ? dailyRows.map(row =>
      `<tr><td><strong>${escapeHtml(row.date)}</strong></td>${dailyCells(calculateMediaProductMetrics(row))}</tr>`
    ).join('') : '<tr><td colspan="14" class="empty-state">선택 기간의 데이터가 없습니다.</td></tr>';
    if (dailyRows.length) {
      const dailyTotal = calculateMediaProductMetrics(dailyRows.reduce(addMediaTotals, { ...blankMediaTotals }));
      prependDailyTotal(tableBody, dailyCells(dailyTotal));
    }
  } catch (error) {
    if (requestId !== mediaProductRequestId) return;
    const message = escapeHtml(error.message);
    kpis.innerHTML = `<p class="empty-state">${message}</p>`;
    ranking.innerHTML = '<p class="empty-state">실제 데이터를 불러오지 못했습니다.</p>';
    tableBody.innerHTML = '<tr><td colspan="14" class="empty-state">실제 데이터를 불러오지 못했습니다.</td></tr>';
  } finally {
    finishLoading();
  }
}

async function renderGaSessionSegments(requestId) {
  const selection = gaSelection();
  const filtered = selection.business !== 'all' || selection.campaign !== 'all';
  document.querySelector('#ga-session-segments-title').textContent = filtered ? 'BY 선택 조건 사용자 세션 비교' : 'BY 세션 비교';
  document.querySelector('#ga-segment-scope').textContent = (filtered
    ? '선택한 조건에 맞는 BY 수동 캠페인으로 유입된 사용자'
    : 'BY 수동 캠페인으로 유입된 사용자') + '의 조회 기간 내 전체 세션을 비교합니다. 각 조건은 서로 다른 세션에서 충족해도 됩니다.';
  const status = document.querySelector('#ga-session-segments-status');
  const body = document.querySelector('#ga-session-segments-body');
  status.textContent = '데이터를 불러오는 중…';
  body.replaceChildren();
  const finishLoading = beginReportLoad('ga-session-segments', 1);
  try {
    const query = new URLSearchParams({ ...selection, start: startDate.value, end: endDate.value });
    const { segments, currencyCode } = await finishLoading.track(
      fetchReportData(`/api/ga-session-segments?${query}`, 'GA4 세션 데이터를 불러오지 못했습니다.'),
    );
    if (requestId !== gaReportRequestId) return;
    const money = /^[A-Z]{3}$/.test(currencyCode ?? '')
      ? new Intl.NumberFormat('ko-KR', { style: 'currency', currency: currencyCode })
      : number;
    const percent = new Intl.NumberFormat('ko-KR', { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const rate = (part, base) => part != null && base > 0 ? percent.format(part / base) : '–';
    const format = (value, formatter = number) => value == null ? '–' : formatter.format(value);
    body.innerHTML = segments.map(segment => `<tr${segment.name === 'PERF + MKT' ? ' class="ga-session-total"' : ''}>
      <th scope="row">${escapeHtml(segment.name)} 세션</th>
      <td>${format(segment.sessions)}</td>
      <td>${format(segment.activeUsers)}</td>
      <td>${format(segment.returningUsers)}</td>
      <td>${rate(segment.returningUsers, segment.activeUsers)}</td>
      <td>${format(segment.transactions)}</td>
      <td>${rate(segment.transactions, segment.activeUsers)}</td>
      <td>${format(segment.purchaseRevenue, money)}</td>
    </tr>`).join('');
    status.textContent = '';
  } catch (error) {
    if (requestId === gaReportRequestId) status.textContent = error.message;
  } finally {
    finishLoading();
  }
}

async function renderGaReport() {
  const requestId = ++gaReportRequestId;
  const kpis = document.querySelector('#ga-kpis');
  const chart = document.querySelector('#ga-daily-chart');
  const campaignRanking = document.querySelector('#ga-purchase-campaigns');
  const tableBody = document.querySelector('#ga-daily-table-body');
  const detailTableBody = document.querySelector('#ga-detail-table-body');
  kpis.innerHTML = chart.innerHTML = campaignRanking.innerHTML = '<p class="empty-state">GA 데이터를 불러오는 중…</p>';
  tableBody.innerHTML = '<tr><td colspan="9" class="empty-state">데이터를 불러오는 중…</td></tr>';
  detailTableBody.innerHTML = '<tr><td colspan="10" class="empty-state">데이터를 불러오는 중…</td></tr>';
  const query = (start, end) => new URLSearchParams({ ...gaSelection(), revenueSource: 'ga4', start, end });
  const finishLoading = beginReportLoad('ga-report', 3);
  void renderGaSessionSegments(requestId);
  try {
    const [currentData, campaignData, detailData] = await Promise.all([
      finishLoading.track(fetchReportData(`/api/overview-metrics?${query(startDate.value, endDate.value)}`, '현재 기간 GA 데이터를 불러오지 못했습니다.')),
      finishLoading.track(fetchReportData(`/api/ga-purchase-campaigns?${query(startDate.value, endDate.value)}`, '세션 캠페인 데이터를 불러오지 못했습니다.')),
      finishLoading.track(fetchReportData(`/api/ga-detail?${query(startDate.value, endDate.value)}`, 'GA 상세 데이터를 불러오지 못했습니다.')),
    ]);
    if (requestId !== gaReportRequestId) return;
    const metrics = {
      sessions: currentData.metrics.sessions, users: currentData.metrics.users, carts: currentData.metrics.carts, purchases: currentData.metrics.conversions, revenue: currentData.metrics.revenue,
      cartRate: currentData.metrics.sessions ? currentData.metrics.carts / currentData.metrics.sessions * 100 : 0,
      conversionRate: currentData.metrics.sessions ? currentData.metrics.conversions / currentData.metrics.sessions * 100 : 0,
      avgDuration: currentData.metrics.avgDuration, newUserShare: currentData.metrics.newUserShare,
      averageOrderValue: currentData.metrics.conversions ? currentData.metrics.revenue / currentData.metrics.conversions : 0,
    };
    const definitions = [
      ['sessions','세션 수'],['users','총 사용자'],['purchases','구매'],['carts','장바구니 추가'],['revenue','매출'],
      ['avgDuration','평균 세션 시간'],['newUserShare','새 사용자 비중'],['conversionRate','구매 전환율'],['cartRate','장바구니 전환율'],['averageOrderValue','객단가'],
    ];
    const format = (key, value) => {
      if (['cartRate', 'conversionRate', 'newUserShare'].includes(key)) return `${value.toFixed(2)}%`;
      if (key === 'avgDuration') { const seconds = Math.round(value); return `${Math.floor(seconds / 60)}분 ${String(seconds % 60).padStart(2, '0')}초`; }
      return number.format(Math.round(value));
    };
    kpis.innerHTML = definitions.map(([key,label]) => `<button type="button" class="campaign-kpi ga-kpi-select${selectedGaTrendMetrics.includes(key) ? ' selected' : ''}" data-ga-metric="${key}" aria-pressed="${selectedGaTrendMetrics.includes(key)}"><span>${label}</span><strong>${format(key, metrics[key])}</strong></button>`).join('');

    const rows = currentData.trend;
    const dailyValue = (row, key) => {
      if (key === 'purchases') return row.conversions;
      if (key === 'cartRate') return row.sessions ? row.carts / row.sessions * 100 : 0;
      if (key === 'conversionRate') return row.sessions ? row.conversions / row.sessions * 100 : 0;
      if (key === 'newUserShare') return row.users ? row.newUsers / row.users * 100 : 0;
      if (key === 'averageOrderValue') return row.conversions ? row.revenue / row.conversions : 0;
      return row[key] ?? 0;
    };
    const renderTrend = () => {
      const selectedDefinitions = definitions.filter(([key]) => selectedGaTrendMetrics.includes(key));
      const trendTitle = document.querySelector('#ga-trend-title');
      const trendDescription = document.querySelector('#ga-trend-description');
      const trendLegend = document.querySelector('#ga-trend-legend');
      const labels = selectedDefinitions.map(([, label]) => label);
      trendTitle.textContent = labels.length ? `일자별 ${labels.join('·')}` : '일자별 GA 성과';
      trendDescription.textContent = '상단 스코어보드에서 최대 3개 지표를 선택할 수 있습니다.';
      trendLegend.innerHTML = selectedDefinitions.map(([key, label], index) => `<span><i class="ga-series-${index + 1}"></i>${label}</span>`).join('');
      if (!rows.length) { chart.innerHTML = '<p class="empty-state">선택 기간의 데이터가 없습니다.</p>'; return; }
      if (!selectedDefinitions.length) { chart.innerHTML = '<p class="empty-state">상단 스코어보드에서 지표를 선택해 주세요.</p>'; return; }
      const width = 760, height = 220, left = 35, right = 20, top = 18, bottom = 32;
      const step = (width-left-right)/rows.length;
      const labelEvery = Math.max(1, Math.ceil(rows.length/8));
      const series = selectedDefinitions.map(([key, label], seriesIndex) => {
        const max = Math.max(...rows.map(row => dailyValue(row, key)), 1) * 1.15;
        const points = rows.map((row, index) => ({ x: left + step * index + step / 2, y: top + (height-top-bottom) * (1-dailyValue(row,key)/max), row }));
        const path = points.map((point,index)=>`${index?'L':'M'} ${point.x} ${point.y}`).join(' ');
        return `<path class="ga-trend-line ga-series-${seriesIndex+1}" d="${path}"/>${points.map(point=>`<circle class="ga-trend-point ga-series-${seriesIndex+1}" cx="${point.x}" cy="${point.y}" r="3"><title>${point.row.date} · ${label} ${format(key,dailyValue(point.row,key))}</title></circle>`).join('')}`;
      }).join('');
      chart.innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(labels.join(', '))} 일자별 추이">${[0,1,2,3].map(index=>`<line class="daily-grid" x1="${left}" y1="${top+index*((height-top-bottom)/3)}" x2="${width-right}" y2="${top+index*((height-top-bottom)/3)}"/>`).join('')}${series}${rows.map((row,index)=>index%labelEvery===0||index===rows.length-1?`<text class="daily-label" x="${left+step*index+step/2}" y="${height-8}" text-anchor="middle">${Number(row.date.slice(5,7))}/${Number(row.date.slice(8,10))}</text>`:'').join('')}</svg>`;
    };
    kpis.querySelectorAll('[data-ga-metric]').forEach(button => button.addEventListener('click', () => {
      const key = button.dataset.gaMetric;
      if (selectedGaTrendMetrics.includes(key)) selectedGaTrendMetrics = selectedGaTrendMetrics.filter(item => item !== key);
      else if (selectedGaTrendMetrics.length < 3) selectedGaTrendMetrics = [...selectedGaTrendMetrics, key];
      else return;
      kpis.querySelectorAll('[data-ga-metric]').forEach(item => {
        const selected = selectedGaTrendMetrics.includes(item.dataset.gaMetric);
        item.classList.toggle('selected', selected);
        item.setAttribute('aria-pressed', String(selected));
      });
      renderTrend();
    }));
    renderTrend();
    const maxPurchases = Math.max(...campaignData.campaigns.map(row => row.purchases), 1);
    campaignRanking.innerHTML = campaignData.campaigns.length ? campaignData.campaigns.map((row,index)=>`<div class="ga-purchase-campaign-row"><span>${String(index+1).padStart(2,'0')}</span><div><strong title="${escapeHtml(row.campaign)}">${escapeHtml(row.campaign)}</strong><i><b style="width:${row.purchases/maxPurchases*100}%"></b></i></div><b>${number.format(row.purchases)}건</b></div>`).join('') : '<p class="empty-state">선택 기간의 구매 캠페인이 없습니다.</p>';
    const dailyGaCells = ({ sessions, users, carts, conversions, revenue }) => {
      const conversionRate = sessions ? conversions / sessions * 100 : 0;
      const cartRate = sessions ? carts / sessions * 100 : 0;
      const revenuePerSession = sessions ? revenue / sessions : 0;
      return `<td>${number.format(sessions)}</td><td>${number.format(users)}</td><td>${number.format(carts)}</td><td>${cartRate.toFixed(2)}%</td><td>${number.format(conversions)}</td><td>${number.format(Math.round(revenue))}</td><td>${conversionRate.toFixed(2)}%</td><td>${number.format(Math.round(revenuePerSession))}</td>`;
    };
    tableBody.innerHTML = rows.length ? rows.map(row =>
      `<tr><td><strong>${escapeHtml(row.date)}</strong></td>${dailyGaCells(row)}</tr>`
    ).join('') : '<tr><td colspan="9" class="empty-state">선택 기간의 데이터가 없습니다.</td></tr>';
    if (rows.length) prependDailyTotal(tableBody, dailyGaCells(currentData.metrics));
    detailTableBody.innerHTML = detailData.rows.length ? detailData.rows.map(row => {
      const cartRate = row.sessions ? row.carts / row.sessions * 100 : 0;
      const conversionRate = row.sessions ? row.purchases / row.sessions * 100 : 0;
      const revenuePerSession = row.sessions ? row.revenue / row.sessions : 0;
      return `<tr><td title="${escapeHtml(row.sourceMedium)}"><strong>${escapeHtml(row.sourceMedium)}</strong></td><td title="${escapeHtml(row.sessionCampaign)}">${escapeHtml(row.sessionCampaign)}</td><td>${number.format(row.sessions)}</td><td>${number.format(row.users)}</td><td>${number.format(row.carts)}</td><td>${cartRate.toFixed(2)}%</td><td>${number.format(row.purchases)}</td><td>${number.format(Math.round(row.revenue))}</td><td>${conversionRate.toFixed(2)}%</td><td>${number.format(Math.round(revenuePerSession))}</td></tr>`;
    }).join('') : '<tr><td colspan="10" class="empty-state">선택 기간의 상세 데이터가 없습니다.</td></tr>';
  } catch (error) {
    if (requestId !== gaReportRequestId) return;
    kpis.innerHTML = `<p class="empty-state">${escapeHtml(error.message)}</p>`;
    chart.innerHTML = campaignRanking.innerHTML = '<p class="empty-state">실제 GA 데이터를 불러오지 못했습니다.</p>';
    tableBody.innerHTML = '<tr><td colspan="9" class="empty-state">실제 GA 데이터를 불러오지 못했습니다.</td></tr>';
    detailTableBody.innerHTML = '<tr><td colspan="10" class="empty-state">실제 GA 상세 데이터를 불러오지 못했습니다.</td></tr>';
  } finally {
    finishLoading();
  }
}

function applyPeriod() {
  const gaReport = isGaReport();
  if (selectedPreset === 'campaign' && !gaReport) {
    const range = selectedCampaignDateRange();
    if (!range) {
      campaignPeriodError.textContent = '시작일을 확인할 수 있는 캠페인을 선택해 주세요.';
      campaignPeriodError.hidden = false;
      return;
    }
    setPeriodInputs(range);
  }
  updateCampaignComparisonDefault();
  const currentValid = validDateRange(startDate.value, endDate.value);
  const mediaTab = isCampaignReport() && activeCampaignTab() === 'media';
  if ((mediaTab || gaReport) && !currentValid) {
    campaignPeriodError.textContent = '조회 기간의 시작일과 종료일을 확인해 주세요.';
    campaignPeriodError.hidden = false;
    return;
  }
  if (!document.querySelector('#campaign-comparison-period').hidden) {
    const comparisonValid = validDateRange(campaignCompareStart.value, campaignCompareEnd.value);
    if (!currentValid || !comparisonValid) {
      campaignPeriodError.textContent = currentValid ? '비교 기간의 시작일과 종료일을 확인해 주세요.' : '조회 기간의 시작일과 종료일을 확인해 주세요.';
      campaignPeriodError.hidden = false;
      return;
    }
  }
  if (currentValid) {
    rememberCampaignPeriod();
    if (mediaTab && dailyReportBrands.has(window.location.hash)) updateDailyBoard();
  }
  campaignPeriodDraft = undefined;
  updatePeriodLabel();
  if (isMediaProductReport()) renderMediaProductReport();
  else if (gaReport) renderGaReport();
  else if (!isCampaignReport()) render(['yesterday', '7'].includes(selectedPreset) ? '7' : '30');
  if (isTestReport()) renderCampaignReport();
  else if (isCampaignReport()) refreshCampaignTabData();
  closePeriodPicker();
}

periodTrigger.addEventListener('click', () => {
  if (!periodPicker.hidden) {
    closePeriodPicker();
    return;
  }
  if (isCampaignReport() || isGaReport()) {
    campaignPeriodDraft = [startDate.value, endDate.value, campaignCompareStart.value, campaignCompareEnd.value, selectedPreset, customCampaignComparison];
  }
  periodPicker.hidden = false;
  periodTrigger.setAttribute('aria-expanded', 'true');
});
document.querySelectorAll('[data-period]').forEach(button => button.addEventListener('click', () => {
  const preset = button.dataset.period;
  if (preset === 'campaign') {
    const range = selectedCampaignDateRange();
    if (!range) return;
    setPeriodInputs(range);
  } else if (preset !== 'custom') setDateRange(preset);
  selectedPreset = preset;
  campaignPeriodError.hidden = true;
  updateCampaignComparisonDefault();
  document.querySelectorAll('[data-period]').forEach(item => item.classList.toggle('active', item === button));
}));
[startDate, endDate].forEach(input => input.addEventListener('change', () => {
  selectedPreset = 'custom';
  updateCampaignComparisonDefault();
}));
[campaignCompareStart, campaignCompareEnd].forEach(input => input.addEventListener('change', () => { customCampaignComparison = true; }));
document.querySelector('#campaign-comparison-reset').addEventListener('click', () => {
  customCampaignComparison = false;
  updateCampaignComparisonDefault();
});
document.querySelector('#period-apply').addEventListener('click', applyPeriod);
document.querySelector('#period-cancel').addEventListener('click', closePeriodPicker);
document.addEventListener('click', event => {
  if (!event.target.closest('#primary-period-control')) closePeriodPicker();
});
document.querySelectorAll('.media-filter button').forEach(button => button.addEventListener('click', () => {
  activeChannel = button.dataset.channel;
  document.querySelectorAll('.media-filter button').forEach(item => item.classList.toggle('active', item === button));
  render(['yesterday', '7'].includes(selectedPreset) ? '7' : '30');
}));
document.querySelectorAll('.sidebar nav a').forEach(link => link.addEventListener('click', () => {
  if (link.hash === window.location.hash) showReportView(link.hash);
}));
document.querySelector('#campaign-select').addEventListener('change', () => {
  selectedCampaign = document.querySelector('#campaign-select').value;
  updateCampaignDrilldown('campaign');
  if (dailyReportBrands.has(window.location.hash)) updateDailyBoard();
  const activeTab = document.querySelector('[data-report-tab].active')?.dataset.reportTab || 'summary';
  showCampaignTab(activeTab);
});
campaignBrandSelect.addEventListener('change', () => showReportView());
document.querySelector('#campaign-business').addEventListener('change', () => {
  const select = document.querySelector('#campaign-select');
  if (!isTestReport() && !select.disabled) {
    setCampaignChoices(select.value);
  }
  updateCampaignDrilldown('business');
  if (dailyReportBrands.has(window.location.hash)) updateDailyBoard();
  if (!isTestReport()) refreshCampaignTabData();
});
document.querySelector('#campaign-media-trigger').addEventListener('click', () => {
  const options = document.querySelector('#campaign-media-options');
  options.hidden = !options.hidden;
  document.querySelector('#campaign-media-trigger').setAttribute('aria-expanded', String(!options.hidden));
});
document.querySelector('#campaign-media-options').addEventListener('change', event => handleCampaignMediaChange(event.target));
document.addEventListener('click', event => {
  if (!event.target.closest('.campaign-media-control')) {
    document.querySelector('#campaign-media-options').hidden = true;
    document.querySelector('#campaign-media-trigger').setAttribute('aria-expanded', 'false');
  }
});
document.querySelectorAll('[data-report-tab]').forEach(button => button.addEventListener('click', () => {
  const tab = button.dataset.reportTab;
  if (!isPrimaryReport() || primaryReportRoutes.get(window.location.hash) === tab) {
    showCampaignTab(tab);
    return;
  }
  const route = [...primaryReportRoutes].find(([, value]) => value === tab)?.[0];
  if (route && window.location.hash !== route) window.location.hash = route;
  else showCampaignTab(tab);
}));
document.querySelector('#creative-upload-form').addEventListener('submit', uploadCampaignCreative);
function updateCreativeFileSummary() {
  const files = [...document.querySelector('#creative-file').files];
  document.querySelector('#creative-file-name').textContent = files.length > 1 ? `${files.length}개 이미지 선택됨` : files[0]?.name || '이미지 선택 또는 Ctrl+V로 붙여넣기';
}
document.querySelector('#creative-file').addEventListener('change', updateCreativeFileSummary);
const creativeLabelInput = document.querySelector('#creative-label');
creativeLabelInput.addEventListener('focus', () => renderCreativeLabelSuggestions(creativeLabelInput.value));
creativeLabelInput.addEventListener('input', () => renderCreativeLabelSuggestions(creativeLabelInput.value));
document.querySelector('#creative-label-suggestions').addEventListener('click', event => {
  const option = event.target.closest('[data-creative-label]');
  if (!option) return;
  creativeLabelInput.value = option.dataset.creativeLabel;
  document.querySelector('#creative-label-suggestions').hidden = true;
  creativeLabelInput.focus();
});
const creativeUploadDialog = document.querySelector('#creative-upload-dialog');
const creativeGalleryDialog = document.querySelector('#creative-gallery-dialog');
const creativeEditDialog = document.querySelector('#creative-edit-dialog');
document.querySelector('#creative-library').addEventListener('click', event => {
  const group = event.target.closest('[data-creative-media][data-creative-label][data-creative-type]');
  if (group) openCreativeGallery(group.dataset.creativeMedia, group.dataset.creativeLabel, group.dataset.creativeType);
});
document.querySelector('#creative-gallery').addEventListener('click', event => {
  const deleteButton = event.target.closest('[data-delete-creative]');
  if (deleteButton) { deleteCampaignCreative(deleteButton.dataset.deleteCreative); return; }
  const card = event.target.closest('[data-edit-creative]');
  if (card) openCreativeEditor(card.dataset.editCreative);
});
document.querySelector('#creative-gallery').addEventListener('keydown', event => {
  const card = event.target.closest('[data-edit-creative]');
  if (card && ['Enter', ' '].includes(event.key)) { event.preventDefault(); openCreativeEditor(card.dataset.editCreative); }
});
document.querySelector('#creative-gallery-close').addEventListener('click', () => creativeGalleryDialog.close());
creativeGalleryDialog.addEventListener('click', event => { if (event.target === creativeGalleryDialog) creativeGalleryDialog.close(); });
document.querySelector('#creative-edit-form').addEventListener('submit', saveCreativeEdit);
document.querySelector('#creative-edit-close').addEventListener('click', () => creativeEditDialog.close());
creativeEditDialog.addEventListener('click', event => { if (event.target === creativeEditDialog) creativeEditDialog.close(); });
document.querySelector('#creative-upload-open').addEventListener('click', () => {
  if (!updateCreativeUploadState()) return;
  document.querySelector('#creative-upload-message').textContent = '';
  creativeUploadDialog.showModal();
  document.querySelector('#creative-media').focus();
});
document.querySelector('#creative-upload-close').addEventListener('click', () => creativeUploadDialog.close());
creativeUploadDialog.addEventListener('click', event => { if (event.target === creativeUploadDialog) creativeUploadDialog.close(); });
creativeUploadDialog.addEventListener('paste', async event => {
  let pastedImages = [...(event.clipboardData?.items ?? [])].filter(item => item.kind === 'file' && item.type.startsWith('image/')).map(item => item.getAsFile()).filter(Boolean);
  const html = event.clipboardData?.getData('text/html') ?? '';
  const imageSources = html ? [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('img')].map(image => image.src).filter(source => /^(data:image\/|https?:\/\/)/.test(source)) : [];
  if (!pastedImages.length && imageSources.length) {
    event.preventDefault();
    const loadedImages = await Promise.allSettled(imageSources.map(async source => {
      const response = await fetch(source, { credentials: 'include' });
      if (!response.ok) throw new Error(`이미지 가져오기 실패 (${response.status})`);
      return response.blob();
    }));
    pastedImages = loadedImages.filter(result => result.status === 'fulfilled' && result.value.type.startsWith('image/')).map(result => result.value);
  }
  if (!pastedImages.length) {
    if (imageSources.length || (!event.target.matches('input, textarea') && (html || event.clipboardData?.files?.length))) {
      document.querySelector('#creative-upload-message').textContent = 'Google Sheets 셀 복사에는 이미지 원본이 포함되지 않았습니다. 이미지 자체를 우클릭해 “이미지 복사”한 뒤 다시 붙여넣어 주세요.';
    }
    return;
  }
  event.preventDefault();
  const allowedTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
  const unsupported = pastedImages.find(file => !allowedTypes.has(file.type));
  const oversized = pastedImages.find(file => file.size > 8 * 1024 * 1024);
  const message = document.querySelector('#creative-upload-message');
  if (unsupported) { message.textContent = '클립보드 이미지는 PNG, JPG, WEBP, GIF 형식만 지원합니다.'; return; }
  if (oversized) { message.textContent = '클립보드 이미지가 8MB를 초과합니다.'; return; }
  const fileInput = document.querySelector('#creative-file');
  const transfer = new DataTransfer();
  [...fileInput.files].forEach(file => transfer.items.add(file));
  const timestamp = Date.now();
  const extensions = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
  pastedImages.forEach((file, index) => transfer.items.add(new File([file], `clipboard-${timestamp}-${index + 1}.${extensions[file.type]}`, { type: file.type, lastModified: timestamp })));
  fileInput.files = transfer.files;
  updateCreativeFileSummary();
  message.textContent = `클립보드 이미지 ${pastedImages.length}개가 추가되었습니다.`;
  document.querySelector('.creative-file-field > span').classList.add('paste-flash');
  window.setTimeout(() => document.querySelector('.creative-file-field > span').classList.remove('paste-flash'), 650);
});
creativeUploadDialog.addEventListener('close', () => {
  document.querySelector('#creative-upload-form').reset();
  document.querySelector('#creative-file-name').textContent = '이미지 선택 또는 Ctrl+V로 붙여넣기';
  document.querySelector('#creative-upload-message').textContent = '';
  document.querySelector('#creative-label-suggestions').hidden = true;
});
document.addEventListener('click', event => {
  if (!event.target.closest('.creative-label-field')) document.querySelector('#creative-label-suggestions').hidden = true;
});
document.querySelector('#campaign-kpis').addEventListener('click', event => {
  const card = event.target.closest('[data-kpi-key]');
  if (card) toggleTrendMetric(card.dataset.kpiKey);
});
document.querySelector('#campaign-kpis').addEventListener('keydown', event => {
  const card = event.target.closest('[data-kpi-key]');
  if (card && ['Enter', ' '].includes(event.key)) { event.preventDefault(); toggleTrendMetric(card.dataset.kpiKey); }
});
document.querySelectorAll('[data-time-unit]').forEach(button => button.addEventListener('click', () => {
  trendTimeUnit = button.dataset.timeUnit;
  document.querySelectorAll('[data-time-unit]').forEach(item => item.classList.toggle('active', item === button));
  renderCampaignReport();
}));
document.querySelectorAll('[data-weekly-ga-view]').forEach(button => button.addEventListener('click', () => {
  weeklyGaViewMode = button.dataset.weeklyGaView;
  document.querySelectorAll('[data-weekly-ga-view]').forEach(item => item.classList.toggle('active', item === button));
  renderWeeklyGaTable(latestWeeklyGaRows);
}));
document.querySelector('#overview-business').addEventListener('change', event => {
  activeOverviewBusiness = event.target.value;
  render(['yesterday', '7'].includes(selectedPreset) ? '7' : '30');
});
document.querySelectorAll('[data-media-product-business]').forEach(button => button.addEventListener('click', () => {
  activeMediaProductBusiness = button.dataset.mediaProductBusiness;
  document.querySelectorAll('[data-media-product-business]').forEach(item => item.classList.toggle('active', item === button));
  renderMediaProductReport();
}));
document.querySelectorAll('[data-media-product-media]').forEach(button => button.addEventListener('click', () => {
  activeMediaProductMedia = button.dataset.mediaProductMedia;
  document.querySelectorAll('[data-media-product-media]').forEach(item => item.classList.toggle('active', item === button));
  renderMediaProductReport();
}));
for (const select of [gaBusinessSelect,gaCampaign]) select.addEventListener('change', () => {
  closePeriodPicker();
  renderGaReport();
});
const weeklyMediaUnitButtons = document.querySelectorAll('[data-weekly-media-unit]');
const mediaPerformancePanel = document.querySelector('.media-performance-panel');
mediaPerformancePanel.addEventListener('click', event => {
  const button = event.target.closest('[data-progress-mode]');
  if (!button || !isCampaignReport() || activeCampaignTab() !== 'media') return;
  const mode = button.dataset.progressMode;
  mediaReportPeriodMode = mediaReportPeriodMode === mode ? null : mode;
  loadCampaignMediaTable();
});
weeklyMediaUnitButtons.forEach(button => button.addEventListener('click', () => {
  weeklyMediaUnit = button.dataset.weeklyMediaUnit;
  weeklyMediaUnitButtons.forEach(item => {
    item.classList.toggle('active', item === button);
    item.setAttribute('aria-pressed', String(item === button));
  });
  renderWeeklyMediaTable();
}));
mediaPerformancePanel.addEventListener('click', event => {
  const row = event.target.closest('.media-drilldown-row');
  const unit = row?.closest('[data-daily-performance-business]')?.dataset.dailyPerformanceBusiness;
  if (row) openMediaDetailDialog(row.dataset.mediaAdType, row.dataset.kpi,
    dailyBusinessReports.get(unit + (row.dataset.month || '')));
});
mediaPerformancePanel.addEventListener('keydown', event => {
  const row = event.target.closest('.media-drilldown-row');
  if (!row || !['Enter', ' '].includes(event.key)) return;
  event.preventDefault();
  row.click();
});
const mediaDetailDialog = document.querySelector('#media-detail-dialog');
document.querySelector('#media-detail-dialog-close').addEventListener('click', () => mediaDetailDialog.close());
document.querySelector('#media-dialog-creative-table thead').addEventListener('click', event => {
  const header = event.target.closest('th[data-sort-key]');
  if (!header) return;
  const key = header.dataset.sortKey;
  creativeSort = creativeSort.key !== key && key === 'adName' ? { key, direction: 'asc' } : nextReportSort(creativeSort, key);
  renderDialogCreativeTable();
});
mediaDetailDialog.addEventListener('click', event => { if (event.target === mediaDetailDialog) mediaDetailDialog.close(); });
window.addEventListener('hashchange', () => showReportView());
window.addEventListener('resize', updateCampaignStickyOffsets);

document.querySelectorAll('table:not(.sortable-creative-table)').forEach(enableReportTableSorting);

const kstYesterday = addDays(getKoreanToday(), -1);
document.querySelector('#campaign-fixed-period-date').textContent = `~${String(kstYesterday.getFullYear()).slice(-2)}/${kstYesterday.getMonth() + 1}/${kstYesterday.getDate()}`;

currentReportRoute();
campaignBrandSelect.value = 'all';
document.querySelector('#campaign-business').value = 'all';
setDateRange(selectedPreset);
applyPeriod();
updateCampaignDrilldown();
showCampaignTab(readCampaignReportTab(), { load: false, persist: false });
showReportView();

const allExport = document.querySelector('#export-tables');
const exportStatus = document.querySelector('#export-status');
const tableExports = [];
for (const wrap of document.querySelectorAll('.table-wrap')) {
  if (!wrap.querySelector('table') && wrap.id !== 'media-breakdown-wrap') continue;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'table-export';
  button.hidden = true;
  wrap.before(button);
  button.addEventListener('click', () => exportReport(button, wrap.querySelector('table')));
  tableExports.push({wrap, button});
}

function refreshExports() {
  let count = 0;
  for (const {wrap, button} of tableExports) {
    const table = wrap.querySelector('table');
    const valid = table?.getClientRects().length && table.querySelector('tbody tr') && !table.querySelector('tbody .empty-state');
    if (button.hidden === Boolean(valid)) button.hidden = !valid;
    if (!valid) continue;
    if (table.closest('main')) count++;
    const title = table.getAttribute('aria-label') || document.getElementById(table.getAttribute('aria-labelledby'))?.innerText
      || wrap.closest('article,section')?.querySelector('h2,h3')?.innerText || '이 표';
    const label = '↓ ' + title + ' 엑셀' + (table.matches('.sales-creative-table') ? ' (이미지 포함)' : '');
    if (button.textContent !== label) button.textContent = label;
  }
  const label = '↓ 전체 엑셀 다운로드 · 표 ' + count + '개';
  if (allExport.textContent !== label) allExport.textContent = label;
  if (allExport.parentElement.hidden !== !count) {
    allExport.parentElement.hidden = !count;
    updateCampaignStickyOffsets();
  }
}
let pendingExportRefresh = false;
const exportObserver = new MutationObserver(() => {
  if (pendingExportRefresh) return;
  pendingExportRefresh = true;
  requestAnimationFrame(() => {
    pendingExportRefresh = false;
    refreshExports();
  });
});
for (const root of document.querySelectorAll('.report-view, dialog')) {
  exportObserver.observe(root, {subtree:true, childList:true, attributes:true, attributeFilter:['hidden','open','class']});
}
refreshExports();
allExport.addEventListener('click', () => exportReport(allExport));
let exportTimer;
async function exportReport(button, table) {
  if (button !== allExport && !table) return;
  button.disabled = true;
  clearTimeout(exportTimer);
  exportStatus.textContent = '엑셀 파일 생성 중…';
  try {
    const { downloadTables } = await import('./report-export.js');
    exportStatus.textContent = await downloadTables(table);
  } catch {
    exportStatus.textContent = '파일 생성에 실패했습니다. 다시 시도해 주세요.';
  } finally {
    button.disabled = false;
    exportTimer = setTimeout(() => { exportStatus.textContent = ''; }, 5000);
  }
}
