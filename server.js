import { performanceReview } from './performance-review.js';
import { gaScope } from './ga-campaign.js';
import { createPreviewLookup } from './preview-deck.js';
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { getAvailableMedia, parseHistoryRows, parseMediaMixRows, parseMediaMixTable, selectMixMonth, selectMediaMixColumns } from './campaign-filters.js';
import { extname, join, normalize } from 'node:path';
import { randomUUID, sign } from 'node:crypto';
import { getCampaignYoy } from './campaign-yoy.js';
import { classifyReportSources, compareCampaignRevenue, createReportSource, isBagCampaign, reportByDailyTable, reportCampaignCreatives, reportForBrand, reportMediaCatalog, reportMediaProducts, reportMediaSnapshot, reportMediaTable, reportOptions, reportOverview, reportSummary, withSalesMonthlyPlans } from './campaign-workbook.js';
import { isCampaignRevenueComparison, mediaQuestionHelp, parseCampaignQuestion, parseMediaQuestion } from './campaign-questions.js';
import { resolveMediaQuestion } from './campaign-question-gpt.js';
import { createAccounts, createAuth } from './auth.js';

function getPort(args = process.argv.slice(2), environment = process.env) {
  const portFlagIndex = args.findIndex(argument =>
    argument === '-p' || argument === '--port' || argument.startsWith('--port='),
  );
  const portArgument = portFlagIndex >= 0 ? args[portFlagIndex] : '';
  const flagPort = Number(
    portArgument.startsWith('--port=')
      ? portArgument.slice('--port='.length)
      : args[portFlagIndex + 1],
  );
  const environmentPort = Number(environment.PORT);

  if (Number.isInteger(flagPort) && flagPort > 0 && flagPort <= 65535) return flagPort;
  if (Number.isInteger(environmentPort) && environmentPort > 0 && environmentPort <= 65535) return environmentPort;
  return 5173;
}

function getHost(args = process.argv.slice(2)) {
  const hostArgument = args.find(argument => argument.startsWith('--host='));
  return hostArgument ? hostArgument.slice('--host='.length) : '0.0.0.0';
}

const port = getPort();
const host = getHost();
const root = process.cwd();
const auth = createAuth();
const accounts = createAccounts(join(root, '.dashboard-data', 'accounts.json'));
const credentialsFile = join(root, '.dashboard-data', 'google-credentials.json');
const getCredentialsPath = () => process.env.GOOGLE_APPLICATION_CREDENTIALS || (existsSync(credentialsFile) ? credentialsFile : null);
const creativeDataRoot = process.env.DASHBOARD_UPLOAD_DIR || join(root, '.dashboard-data');
const creativeImageRoot = join(creativeDataRoot, 'creatives');
const creativeMetadataPath = join(creativeDataRoot, 'creatives.json');
const dailyReportFiles = new Map(['by', 'bk'].map(brand => [
  `/api/${brand}-daily-reports`, join(creativeDataRoot, `${brand}-daily-reports.json`),
]));
const dailyPostLimit = 4;
const dailyBoardPageSize = 4;
const localCreativePreviewRoot = join(root, '.dashboard-data', 'campaign-creative-preview');
const previewRoots = [localCreativePreviewRoot, join(root, 'data', 'campaign-creative-preview')];
const creativePreviewFilename = /^[a-f0-9]{16}\.(?:jpe?g|png)$/;
const creativeDecks = new Map([
  ['WinterKids', [
    { label: '키즈 책가방 게재보고', id: '1L7Eit3nFS1z3xKGyVBdSYu0K6R6EWjh7nUu1rWs9Tgo' },
    { label: '키즈 26FW 게재보고', id: '1g03epRLbyk_vjIbWsWAUyj7kdA6TB8RNPqp36KCkTgg' },
    { label: 'BK 운영 게재보고', id: '1GsGFf0HZq88eny7B73q2gBIC4MRbDLb88myHuJ1fThk' },
  ]],
  ['Sales', '1JziKDGuZUi0LZlZEYp0N4rwQ57zNy7g8pXVD4NCnFOU'],
  ['InvisibleWhite', '1s-jPg8bTtpPxNs0Ai1SQqmTv3WrqueSUbEv_JBJNQqo'],
  ['Diafuse', '1d61VFxYv_5m21GVgGNE8XYBqZwrSkC78XeTHtVWlCkg'],
  ['Skyweb', '1NJyTW_fIx1nPQt_MOSv8NLwqjvDGrUt218mnAKWFNDk'],
  ['Stonemaster', '1k_NGT85xrqGx2eYfGsFDhUMDzo7YEiPM6LvVZcKUveM'],
  ['Hima WSP', '1lcZaWrgI47oyXOtup0JgBQ-TbZZaz3Gs1QqLnmnKzu8'],
  ['Toughshield', '1BoM2N6REsqhCwlbBxREzyxX14TTvk7Uw_QqA_tRy8OY'],
]);
const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

function readCreativeMetadata() {
  if (!existsSync(creativeMetadataPath)) return [];
  try { return JSON.parse(readFileSync(creativeMetadataPath, 'utf8')); }
  catch { return []; }
}

function saveCreativeMetadata(items) {
  mkdirSync(creativeDataRoot, { recursive: true });
  writeFileSync(creativeMetadataPath, JSON.stringify(items, null, 2), 'utf8');
}

function readJsonBody(request, maxBytes = 12 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let rejected = false;
    const chunks = [];
    request.on('data', chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        if (!rejected) reject(new Error('업로드 파일이 너무 큽니다.'));
        rejected = true;
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (rejected) return;
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new Error('업로드 요청 형식이 올바르지 않습니다.')); }
    });
    request.on('error', reject);
  });
}

const campaignSheet = {
  spreadsheetId: '1AJpOzH3wc3NNxpgaJXPE5F7bshoqLM8L5B9bbadDHK4',
  ranges: ["'미디어믹스'!A:AA", "'UTM 누적(26FW~)'!F3:V26", "'UTM 누적(26FW~)'!F46:AF"],
  optionalRanges: [['히스토리', "'히스토리'!A:Z"], ['YoY 데이터', "'YoY 데이터'!A:I"]],
};
let campaignCache = { expiresAt: 0, values: null };

const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const gaDataPropertyUrl = 'https://analyticsdata.googleapis.com/v1beta/properties/496808362';

async function getGoogleAccessToken(scope = 'https://www.googleapis.com/auth/spreadsheets.readonly') {
  const credentialsPath = getCredentialsPath();
  if (!credentialsPath) {
    // Cloud Run supplies short lived tokens for its runtime service account.
    const metadata = await fetch(`http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token?scopes=${encodeURIComponent(scope)}`, {
      headers: { 'Metadata-Flavor': 'Google' },
    });
    if (!metadata.ok) throw new Error('Google 서비스 계정 인증을 확인해 주세요.');
    const result = await metadata.json();
    if (!result.access_token) throw new Error('Google 서비스 계정 토큰을 받지 못했습니다.');
    return result.access_token;
  }

  const credentials = JSON.parse(readFileSync(credentialsPath, 'utf8'));
  const issuedAt = Math.floor(Date.now() / 1000);
  const unsignedToken = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
    iss: credentials.client_email,
    scope,
    aud: 'https://oauth2.googleapis.com/token',
    iat: issuedAt,
    exp: issuedAt + 3600,
  })}`;
  const signature = sign('RSA-SHA256', Buffer.from(unsignedToken), credentials.private_key).toString('base64url');
  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsignedToken}.${signature}`,
    }),
  });
  const tokenResult = await tokenResponse.json();
  if (!tokenResponse.ok) throw new Error(`Google OAuth 인증 실패 (${tokenResponse.status})`);
  return tokenResult.access_token;
}

async function getGaTotalRevenue({ scope, business = 'all', startDate, endDate, dimensions = [] }) {
  const accessToken = await getGoogleAccessToken('https://www.googleapis.com/auth/analytics.readonly');
  const apiResponse = await fetch(`${gaDataPropertyUrl}:runReport`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      dateRanges: [{ startDate, endDate }],
      dimensions: dimensions.map(name => ({ name })),
      metrics: [{ name: 'totalRevenue' }],
      dimensionFilter: scope.dimensionFilter,
      limit: 100000,
    }),
  });
  const result = await apiResponse.json();
  if (!apiResponse.ok) throw new Error(`GA Data API 조회 실패 (${apiResponse.status}): ${result.error?.message ?? '알 수 없는 오류'}`);
  return (result.rows ?? []).map(row => ({
    dimensions: (row.dimensionValues ?? []).map(value => value.value ?? ''),
    totalRevenue: Number(row.metricValues?.[0]?.value ?? 0),
  }));
}

async function getGaSessionSegments({ scope, startDate, endDate }) {
  const query = `WITH events AS (
    SELECT
      user_pseudo_id,
      NULLIF(user_id, '') AS login_id,
      event_timestamp,
      (SELECT MAX(value.int_value) FROM UNNEST(event_params) WHERE key = 'ga_session_id') AS session_id,
      (SELECT MAX(value.int_value) FROM UNNEST(event_params) WHERE key = 'ga_session_number') AS session_number,
      UPPER(session_traffic_source_last_click.manual_campaign.campaign_name) AS campaign_name,
      event_name,
      is_active_user,
      ecommerce.purchase_revenue AS purchase_revenue,
      ecommerce.refund_value AS refund_value
    FROM \`planar-method-169102.analytics_496808362.events_*\`
    WHERE _TABLE_SUFFIX BETWEEN FORMAT_DATE('%Y%m%d', @start_date) AND FORMAT_DATE('%Y%m%d', @end_date)
  ), session_events AS (
    SELECT *,
      FIRST_VALUE(login_id IGNORE NULLS) OVER session_window AS first_login,
      MIN(IF(login_id IS NOT NULL, event_timestamp, NULL)) OVER session_window AS first_login_at
    FROM events
    WHERE user_pseudo_id IS NOT NULL AND session_id IS NOT NULL
    WINDOW session_window AS (
      PARTITION BY user_pseudo_id, session_id ORDER BY event_timestamp, login_id
      ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING
    )
  ), identified AS (
    SELECT *,
      COALESCE(CONCAT('u:', login_id),
        IF(event_timestamp < first_login_at, CONCAT('u:', first_login), NULL),
        CONCAT('d:', user_pseudo_id)) AS visitor,
      CONCAT(user_pseudo_id, ':', CAST(session_id AS STRING)) AS session_key
    FROM session_events
  ), period_users AS (
    SELECT
      visitor, session_key,
      LOGICAL_OR(${scope.segmented ? scope.sql('campaign_name', true) : "STRPOS(campaign_name, 'BY') > 0"}) OVER w AS in_scope,
      LOGICAL_OR(STRPOS(campaign_name, 'PERF') > 0) OVER w AS is_perf,
      LOGICAL_OR(STRPOS(campaign_name, 'MKT') > 0) OVER w AS is_mkt,
      is_active_user, session_number,
      event_name, purchase_revenue, refund_value
    FROM identified
    WINDOW w AS (PARTITION BY visitor)
  )
  SELECT segment, COUNT(DISTINCT session_key) AS sessions,
      COUNT(DISTINCT IF(is_active_user, visitor, NULL)) AS active_users,
      COUNT(DISTINCT IF(is_active_user AND session_number > 1, visitor, NULL)) AS returning_users,
      COUNTIF(
        event_name IN ('purchase', 'ecommerce_purchase', 'in_app_purchase', 'app_store_subscription_renew', 'app_store_subscription_convert', 'refund')
        AND purchase_revenue IS NOT NULL
      ) AS transactions,
      COUNTIF(event_name = 'purchase') AS purchases,
      SUM(COALESCE(purchase_revenue, 0) - COALESCE(refund_value, 0)) AS purchase_revenue
  FROM UNNEST(['PERF', 'MKT', 'PERF + MKT']) AS segment WITH OFFSET AS segment_order
  LEFT JOIN period_users ON in_scope AND (
    (segment = 'PERF' AND is_perf)
    OR (segment = 'MKT' AND is_mkt)
    OR (segment = 'PERF + MKT' AND is_perf AND is_mkt)
  )
  GROUP BY segment, segment_order
  ORDER BY segment_order`;
  const accessToken = await getGoogleAccessToken('https://www.googleapis.com/auth/bigquery.readonly');
  const queryParameters = [
    { name: 'start_date', parameterType: { type: 'DATE' }, parameterValue: { value: startDate } },
    { name: 'end_date', parameterType: { type: 'DATE' }, parameterValue: { value: endDate } },
  ];
  const rows = await queryDashboardBigQuery(query, accessToken, queryParameters);
  return {
    currencyCode: 'KRW',
    segments: rows.map(({ f }) => ({
      name: f[0].v,
      sessions: Number(f[1].v),
      activeUsers: Number(f[2].v),
      returningUsers: Number(f[3].v),
      transactions: Number(f[4].v),
      ecommercePurchases: Number(f[5].v),
      purchaseRevenue: Number(f[6].v),
    })),
  };
}

async function queryDashboardBigQuery(query, accessToken, queryParameters) {
  const response = await fetch('https://bigquery.googleapis.com/bigquery/v2/projects/planar-method-169102/queries', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, useLegacySql: false, location: 'asia-northeast3', timeoutMs: 30000, parameterMode: 'NAMED', queryParameters }),
  });
  const result = await response.json();
  if (!response.ok || result.errors?.length) throw new Error(`BigQuery 조회 실패 (${response.status}): ${result.errors?.[0]?.message ?? result.error?.message ?? '알 수 없는 오류'}`);
  if (!result.jobComplete) throw new Error('BigQuery 조회 시간이 초과되었습니다.');
  return result.rows ?? [];
}

async function getCampaignFilters() {
  if (campaignCache.expiresAt > Date.now()) return campaignCache.values;

  const accessToken = await getGoogleAccessToken();
  const headers = { Authorization: `Bearer ${accessToken}` };
  const root = `https://sheets.googleapis.com/v4/spreadsheets/${campaignSheet.spreadsheetId}`;
  const metadataResponse = await fetch(`${root}?fields=sheets(properties(title))`, { headers });
  if (!metadataResponse.ok) throw new Error(`통합 Google Sheets 메타데이터 조회 실패 (${metadataResponse.status})`);
  const metadata = await metadataResponse.json();
  const titles = new Set((metadata.sheets ?? []).map(sheet => sheet.properties.title));
  const optional = campaignSheet.optionalRanges.filter(([title]) => titles.has(title));
  const rangeParams = [...campaignSheet.ranges, ...optional.map(([, range]) => range)]
    .map(range => `ranges=${encodeURIComponent(range)}`).join('&');
  const sheetResponse = await fetch(`${root}/values:batchGet?${rangeParams}&majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE`, { headers });
  if (!sheetResponse.ok) throw new Error(`통합 Google Sheets 조회 실패 (${sheetResponse.status})`);
  const sheetResult = await sheetResponse.json();
  const [mediaMixRows = [], utmIndexRows = [], utmRows = [], ...optionalValues] = (sheetResult.valueRanges ?? []).map(item => item.values ?? []);
  const optionalRows = new Map(optional.map(([title], index) => [title, optionalValues[index] ?? []]));
  const rawHistoryRows = optionalRows.get('히스토리') ?? [];
  const yoyRows = optionalRows.get('YoY 데이터') ?? [];
  const { campaigns, mediaAdTypes, filterRows } = parseMediaMixRows(mediaMixRows);
  const mediaMixTable = parseMediaMixTable(mediaMixRows);
  const historyRows = parseHistoryRows(rawHistoryRows);
  const mapping = new Map(mediaAdTypes.map(label => [label, new Set()]));
  for (const row of [...utmIndexRows, ...utmRows]) {
    const label = String(row[0] ?? '').trim();
    const mediaCode = String(row[15] ?? '').trim();
    const productCode = String(row[16] ?? '').trim();
    if (!mapping.has(label)) continue;
    const codes = mediaCode && productCode
      ? [mediaCode, productCode]
      : String(row[26] ?? '').trim().split('_').slice(-2);
    if (codes.length === 2 && codes.every(Boolean)) mapping.get(label).add(`_${codes.join('_')}`.toUpperCase());
  }
  const mediaFilters = Object.fromEntries([...mapping].map(([label, needles]) => [label, [...needles]]));
  const values = { campaigns, mediaAdTypes, filterRows, mediaFilters, historyRows, mediaMixTable, yoyRows };
  campaignCache = { expiresAt: Date.now() + 5 * 60 * 1000, values };
  return values;
}

const lookupPreviews = createPreviewLookup(getGoogleAccessToken);
const autoPreviewRoot = join(creativeDataRoot, 'automatic-previews');
const getReportRecords = createReportSource(getGoogleAccessToken, campaignSheet.spreadsheetId);
let mappedReport;
async function getWorkbookCampaignReport(filters) {
  const records = await getReportRecords();
  if (mappedReport?.records !== records || mappedReport?.filters !== filters) {
    const report = classifyReportSources(records.BY, records.BK, filters);
    mappedReport = { records, filters, report: { ...report, skippedTabs: records.skippedTabs } };
  }
  return mappedReport.report;
}

const reportYesterday = () => new Date(Date.now() + 9 * 3600000 - 86400000).toISOString().slice(0, 10);
const isCalendarDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') && Number.isFinite(Date.parse(value))
  && new Date(value).toISOString().slice(0, 10) === value;

async function getOverviewMetrics({ scope, business, startDate, endDate, useGaTotalRevenue = false }) {
  const accessToken = await getGoogleAccessToken('https://www.googleapis.com/auth/bigquery.readonly');
  const queryParameters = [
    { name: 'business', parameterType: { type: 'STRING' }, parameterValue: { value: business } },
    { name: 'start_date', parameterType: { type: 'DATE' }, parameterValue: { value: startDate } },
    { name: 'end_date', parameterType: { type: 'DATE' }, parameterValue: { value: endDate } },
  ];
  const dailyQuery = `WITH media_daily AS (
    SELECT
      datestamp AS metric_date,
      COALESCE(SUM(impression), 0) AS impressions,
      COALESCE(SUM(click), 0) AS clicks,
      COALESCE(SUM(CASE WHEN media = '메타' THEN video_3s_view ELSE view_count END), 0) AS views,
      COALESCE(SUM(cost), 0) AS cost
    FROM \`planar-method-169102.61217_blackyak.blackyak_media_data_view\`
    WHERE datestamp BETWEEN @start_date AND @end_date
      AND ${scope.sql('campaign_name')}
      AND (@business = 'all' OR IF(STRPOS(UPPER(COALESCE(campaign_name, '')), 'MKT') > 0, 'MKT', 'PERF') = @business)
    GROUP BY metric_date
  ), ga_events AS (
    SELECT
      PARSE_DATE('%Y%m%d', _TABLE_SUFFIX) AS metric_date,
      CASE
        WHEN STRPOS(UPPER(COALESCE(session_traffic_source_last_click.cross_channel_campaign.campaign_name, '')), 'MKT') > 0 THEN 'MKT'
        WHEN STRPOS(UPPER(COALESCE(session_traffic_source_last_click.cross_channel_campaign.campaign_name, '')), '_EC_') > 0
          OR STRPOS(UPPER(COALESCE(session_traffic_source_last_click.cross_channel_campaign.campaign_name, '')), 'PERF') > 0 THEN 'PERF'
        ELSE NULL
      END AS business_unit,
      user_pseudo_id,
      (SELECT value.int_value FROM UNNEST(event_params) WHERE key = 'ga_session_id') AS ga_session_id,
      event_timestamp,
      event_name,
      ecommerce.purchase_revenue AS purchase_revenue
    FROM \`planar-method-169102.analytics_496808362.events_*\`
    WHERE _TABLE_SUFFIX BETWEEN FORMAT_DATE('%Y%m%d', @start_date) AND FORMAT_DATE('%Y%m%d', @end_date)
      AND ${scope.sql('session_traffic_source_last_click.cross_channel_campaign.campaign_name')}
  ), ga_sessions AS (
    SELECT
      metric_date,
      business_unit,
      user_pseudo_id,
      ga_session_id,
      SAFE_DIVIDE(MAX(event_timestamp) - MIN(event_timestamp), 1000000) AS session_duration,
      LOGICAL_OR(event_name IN ('first_visit', 'first_open')) AS is_new_user,
      COUNTIF(event_name = 'add_to_cart') AS carts,
      COUNTIF(event_name = 'purchase') AS purchases,
      COALESCE(SUM(IF(event_name = 'purchase', purchase_revenue, 0)), 0) AS revenue
    FROM ga_events
    WHERE business_unit IS NOT NULL AND (@business = 'all' OR business_unit = @business)
    GROUP BY metric_date, business_unit, user_pseudo_id, ga_session_id
  ), ga_daily AS (
    SELECT
      metric_date,
      COUNTIF(ga_session_id IS NOT NULL) AS sessions,
      COUNT(DISTINCT user_pseudo_id) AS users,
      COUNT(DISTINCT IF(is_new_user, user_pseudo_id, NULL)) AS new_users,
      AVG(IF(ga_session_id IS NULL, NULL, session_duration)) AS avg_duration,
      SUM(carts) AS carts,
      SUM(purchases) AS purchases,
      SUM(revenue) AS revenue
    FROM ga_sessions
    GROUP BY metric_date
  ), dates AS (
    SELECT metric_date FROM UNNEST(GENERATE_DATE_ARRAY(@start_date, @end_date)) AS metric_date
  )
  SELECT CAST(dates.metric_date AS STRING), COALESCE(impressions, 0), COALESCE(clicks, 0), COALESCE(views, 0), COALESCE(cost, 0),
    COALESCE(purchases, 0), COALESCE(revenue, 0), COALESCE(sessions, 0), COALESCE(users, 0), COALESCE(carts, 0), COALESCE(avg_duration, 0), COALESCE(new_users, 0)
  FROM dates LEFT JOIN media_daily USING (metric_date) LEFT JOIN ga_daily USING (metric_date)
  ORDER BY metric_date`;
  const channelQuery = `SELECT COALESCE(media, '미분류') AS media, COALESCE(SUM(cost), 0) AS cost
    FROM \`planar-method-169102.61217_blackyak.blackyak_media_data_view\`
    WHERE datestamp BETWEEN @start_date AND @end_date
      AND ${scope.sql('campaign_name')}
      AND (@business = 'all' OR IF(STRPOS(UPPER(COALESCE(campaign_name, '')), 'MKT') > 0, 'MKT', 'PERF') = @business)
    GROUP BY media ORDER BY cost DESC`;
  const [dailyRows, channelRows] = await Promise.all(
    [dailyQuery, channelQuery].map(query => queryDashboardBigQuery(query, accessToken, queryParameters)),
  );
  const trend = dailyRows.map(row => ({
    date: row.f[0]?.v,
    impressions: Number(row.f[1]?.v ?? 0), clicks: Number(row.f[2]?.v ?? 0), views: Number(row.f[3]?.v ?? 0), cost: Number(row.f[4]?.v ?? 0),
    conversions: Number(row.f[5]?.v ?? 0), revenue: Number(row.f[6]?.v ?? 0), sessions: Number(row.f[7]?.v ?? 0), users: Number(row.f[8]?.v ?? 0), carts: Number(row.f[9]?.v ?? 0), avgDuration: Number(row.f[10]?.v ?? 0), newUsers: Number(row.f[11]?.v ?? 0),
  }));
  if (useGaTotalRevenue) {
    try {
      const gaRevenueRows = await getGaTotalRevenue({ scope, business, startDate, endDate, dimensions: ['date'] });
      const revenueByDate = new Map(gaRevenueRows.map(row => [row.dimensions[0], row.totalRevenue]));
      trend.forEach(row => { row.revenue = revenueByDate.get(row.date.replaceAll('-', '')) ?? 0; });
    } catch (error) {
      console.warn(`GA totalRevenue fallback: ${error.message}`);
    }
  }
  const totals = trend.reduce((sum, row) => {
    ['impressions', 'clicks', 'views', 'cost', 'conversions', 'revenue', 'sessions', 'users', 'carts', 'newUsers'].forEach(key => { sum[key] += row[key]; });
    return sum;
  }, { impressions: 0, clicks: 0, views: 0, cost: 0, conversions: 0, revenue: 0, sessions: 0, users: 0, carts: 0, newUsers: 0 });
  const metrics = {
    ...totals,
    cpm: totals.impressions ? totals.cost / totals.impressions * 1000 : 0,
    ctr: totals.impressions ? totals.clicks / totals.impressions * 100 : 0,
    cpv: totals.views ? totals.cost / totals.views : 0,
    purchaseRate: totals.clicks ? totals.conversions / totals.clicks * 100 : 0,
    cartRate: totals.sessions ? totals.carts / totals.sessions * 100 : 0,
    avgDuration: totals.sessions ? trend.reduce((sum, row) => sum + row.avgDuration * row.sessions, 0) / totals.sessions : 0,
    newUserShare: totals.users ? totals.newUsers / totals.users * 100 : 0,
    cpo: totals.conversions ? totals.cost / totals.conversions : 0,
    roas: totals.cost ? totals.revenue / totals.cost * 100 : 0,
  };
  const channels = channelRows.map(row => ({ channel: row.f[0]?.v ?? '미분류', cost: Number(row.f[1]?.v ?? 0) }));
  return { metrics, trend, channels };
}

async function getGaDetailData({ scope, business, startDate, endDate, useGaTotalRevenue = false }) {
  const accessToken = await getGoogleAccessToken('https://www.googleapis.com/auth/bigquery.readonly');
  const query = `WITH ga_events AS (
    SELECT
      PARSE_DATE('%Y%m%d', _TABLE_SUFFIX) AS metric_date,
      CASE
        WHEN STRPOS(UPPER(COALESCE(session_traffic_source_last_click.cross_channel_campaign.campaign_name, '')), 'MKT') > 0 THEN 'MKT'
        WHEN STRPOS(UPPER(COALESCE(session_traffic_source_last_click.cross_channel_campaign.campaign_name, '')), '_EC_') > 0
          OR STRPOS(UPPER(COALESCE(session_traffic_source_last_click.cross_channel_campaign.campaign_name, '')), 'PERF') > 0 THEN 'PERF'
        ELSE NULL
      END AS business_unit,
      CONCAT(COALESCE(session_traffic_source_last_click.cross_channel_campaign.source, '(not set)'), ' / ', COALESCE(session_traffic_source_last_click.cross_channel_campaign.medium, '(not set)')) AS source_medium,
      COALESCE(NULLIF(session_traffic_source_last_click.cross_channel_campaign.campaign_name, ''), '(not set)') AS session_campaign,
      user_pseudo_id,
      (SELECT value.int_value FROM UNNEST(event_params) WHERE key = 'ga_session_id') AS ga_session_id,
      event_name,
      ecommerce.purchase_revenue AS purchase_revenue
    FROM \`planar-method-169102.analytics_496808362.events_*\`
    WHERE _TABLE_SUFFIX BETWEEN FORMAT_DATE('%Y%m%d', @start_date) AND FORMAT_DATE('%Y%m%d', @end_date)
      AND ${scope.sql('session_traffic_source_last_click.cross_channel_campaign.campaign_name')}
  ), ga_sessions AS (
    SELECT
      metric_date,
      MAX(source_medium) AS source_medium,
      MAX(session_campaign) AS session_campaign,
      user_pseudo_id,
      ga_session_id,
      COUNTIF(event_name = 'add_to_cart') AS carts,
      COUNTIF(event_name = 'purchase') AS purchases,
      COALESCE(SUM(IF(event_name = 'purchase', purchase_revenue, 0)), 0) AS revenue
    FROM ga_events
    WHERE business_unit IS NOT NULL AND (@business = 'all' OR business_unit = @business)
    GROUP BY metric_date, business_unit, user_pseudo_id, ga_session_id
  )
  SELECT source_medium, session_campaign,
    COUNTIF(ga_session_id IS NOT NULL) AS sessions,
    COUNT(DISTINCT user_pseudo_id) AS users,
    SUM(carts) AS carts,
    SUM(purchases) AS purchases,
    SUM(revenue) AS revenue
  FROM ga_sessions
  GROUP BY source_medium, session_campaign
  ORDER BY sessions DESC, revenue DESC
  LIMIT 1000`;
  const queryResponse = await fetch('https://bigquery.googleapis.com/bigquery/v2/projects/planar-method-169102/queries', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query, useLegacySql: false, location: 'asia-northeast3', timeoutMs: 30000, parameterMode: 'NAMED',
      queryParameters: [
        { name: 'business', parameterType: { type: 'STRING' }, parameterValue: { value: business } },
        { name: 'start_date', parameterType: { type: 'DATE' }, parameterValue: { value: startDate } },
        { name: 'end_date', parameterType: { type: 'DATE' }, parameterValue: { value: endDate } },
      ],
    }),
  });
  const result = await queryResponse.json();
  if (!queryResponse.ok || result.errors?.length) throw new Error(`BigQuery 조회 실패 (${queryResponse.status}): ${result.errors?.[0]?.message ?? result.error?.message ?? '알 수 없는 오류'}`);
  if (!result.jobComplete) throw new Error('BigQuery 조회 시간이 초과되었습니다.');
  const rows = (result.rows ?? []).map(row => ({
    sourceMedium: row.f[0]?.v ?? '(not set)', sessionCampaign: row.f[1]?.v ?? '(not set)',
    sessions: Number(row.f[2]?.v ?? 0), users: Number(row.f[3]?.v ?? 0), carts: Number(row.f[4]?.v ?? 0),
    purchases: Number(row.f[5]?.v ?? 0), revenue: Number(row.f[6]?.v ?? 0),
  }));
  if (useGaTotalRevenue) {
    try {
      const gaRevenueRows = await getGaTotalRevenue({ scope, business, startDate, endDate, dimensions: ['sessionSourceMedium', 'sessionCampaignName'] });
      const revenueByDimension = new Map(gaRevenueRows.map(row => [row.dimensions.join('\u0000'), row.totalRevenue]));
      rows.forEach(row => { row.revenue = revenueByDimension.get(`${row.sourceMedium}\u0000${row.sessionCampaign}`) ?? 0; });
    } catch (error) {
      console.warn(`GA detail totalRevenue fallback: ${error.message}`);
    }
  }
  return rows;
}

async function getGaPurchaseCampaigns({ scope, business, startDate, endDate }) {
  const accessToken = await getGoogleAccessToken('https://www.googleapis.com/auth/bigquery.readonly');
  const query = `WITH purchase_events AS (
    SELECT
      COALESCE(session_traffic_source_last_click.cross_channel_campaign.campaign_name, '') AS campaign_name,
      CASE
        WHEN STRPOS(UPPER(COALESCE(session_traffic_source_last_click.cross_channel_campaign.campaign_name, '')), 'MKT') > 0 THEN 'MKT'
        WHEN STRPOS(UPPER(COALESCE(session_traffic_source_last_click.cross_channel_campaign.campaign_name, '')), '_EC_') > 0
          OR STRPOS(UPPER(COALESCE(session_traffic_source_last_click.cross_channel_campaign.campaign_name, '')), 'PERF') > 0 THEN 'PERF'
        ELSE NULL
      END AS business,
      ecommerce.purchase_revenue AS purchase_revenue
    FROM \`planar-method-169102.analytics_496808362.events_*\`
    WHERE _TABLE_SUFFIX BETWEEN FORMAT_DATE('%Y%m%d', @start_date) AND FORMAT_DATE('%Y%m%d', @end_date)
      AND ${scope.sql('session_traffic_source_last_click.cross_channel_campaign.campaign_name')}
      AND event_name = 'purchase'
  )
  SELECT campaign_name, COUNT(*) AS purchases, COALESCE(SUM(purchase_revenue), 0) AS revenue
  FROM purchase_events
  WHERE business IS NOT NULL
    AND campaign_name != ''
    AND LOWER(TRIM(campaign_name)) NOT IN (
      '(direct)', 'direct', '(referral)', 'referral', '(not set)', 'not set',
      '(organic)', 'organic', '(none)', 'none', '(unassigned)', 'unassigned'
    )
    AND (@business = 'all' OR business = @business)
  GROUP BY campaign_name
  ORDER BY purchases DESC, revenue DESC
  LIMIT 10`;
  const queryResponse = await fetch('https://bigquery.googleapis.com/bigquery/v2/projects/planar-method-169102/queries', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query, useLegacySql: false, location: 'asia-northeast3', timeoutMs: 30000, parameterMode: 'NAMED',
      queryParameters: [
        { name: 'business', parameterType: { type: 'STRING' }, parameterValue: { value: business } },
        { name: 'start_date', parameterType: { type: 'DATE' }, parameterValue: { value: startDate } },
        { name: 'end_date', parameterType: { type: 'DATE' }, parameterValue: { value: endDate } },
      ],
    }),
  });
  const result = await queryResponse.json();
  if (!queryResponse.ok || result.errors?.length) throw new Error(`BigQuery 조회 실패 (${queryResponse.status}): ${result.errors?.[0]?.message ?? result.error?.message ?? '알 수 없는 오류'}`);
  if (!result.jobComplete) throw new Error('BigQuery 조회 시간이 초과되었습니다.');
  return (result.rows ?? []).map(row => ({ campaign: row.f[0]?.v, purchases: Number(row.f[1]?.v ?? 0), revenue: Number(row.f[2]?.v ?? 0) }));
}

const server = createServer(async (request, response) => {
  let pathname;
  try { pathname = decodeURIComponent(new URL(request.url, `http://${request.headers.host}`).pathname); }
  catch { response.writeHead(400); response.end(); return; }
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  const json = (status, data) => { response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); response.end(JSON.stringify(data)); };
  const cookie = (value, age) => `dashboard_session=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${request.socket.encrypted || process.env.DASHBOARD_SECURE_COOKIE === 'true' ? '; Secure' : ''}`;
  if (!['GET', 'HEAD'].includes(request.method)) {
    let crossOrigin = request.headers['sec-fetch-site'] === 'cross-site';
    if (request.headers.origin) {
      try { crossOrigin ||= new URL(request.headers.origin).host !== request.headers.host; } catch { crossOrigin = true; }
    }
    if (crossOrigin) { json(403, { error: '허용되지 않은 요청입니다.' }); return; }
  }
  if (pathname === '/api/login') {
    if (request.method !== 'POST') { json(405, { error: '허용되지 않은 요청입니다.' }); return; }
    if (!auth.allowed(request.socket.remoteAddress)) { json(429, { error: '잠시 후 다시 시도해 주세요.' }); return; }
    try {
      const body = await readJsonBody(request, 4096);
      const user = accounts.authenticate(body?.username, body?.password);
      if (!user) { json(401, { error: 'ID 또는 비밀번호를 확인해 주세요.' }); return; }
      response.setHeader('Set-Cookie', cookie(auth.login(request, user), 8 * 3600));
      json(200, { ok: true });
    } catch { json(400, { error: '로그인 요청을 확인해 주세요.' }); }
    return;
  }
  const publicFiles = new Set(['/login', '/login.html', '/account.css', '/account.js', '/assets/blackyak-modern-logo.png']);
  if (!publicFiles.has(pathname) && !auth.authenticated(request)) {
    if (pathname.startsWith('/api/')) json(401, { error: '로그인이 필요합니다.' });
    else { response.writeHead(302, { Location: '/login' }); response.end(); }
    return;
  }
  if (pathname === '/api/logout') {
    if (request.method !== 'POST') { json(405, { error: '허용되지 않은 요청입니다.' }); return; }
    auth.logout(request); response.setHeader('Set-Cookie', cookie('', 0)); json(200, { ok: true }); return;
  }
  if (pathname === '/api/credentials') {
    if (request.method === 'GET') { const path = getCredentialsPath(); json(200, { configured: Boolean(path && existsSync(path)) }); return; }
    json(405, { error: '허용되지 않은 요청입니다.' });
    return;
  }
  if (pathname === '/api/performance-review') {
    const params = new URL(request.url, 'http://localhost').searchParams;
    const month = params.get('month');
    const brand = params.get('brand');
    if (request.method !== 'GET') return json(405, {});
    if (!/^20\d{2}-(0[1-9]|1[012])$/.test(month) || !['BY','BK','all'].includes(brand)) return json(400, {});
    try {
      const source = await getWorkbookCampaignReport(await getCampaignFilters());
      const reports = (brand === 'all' ? ['BY','BK'] : [brand]).map(key => reportForBrand(source,key));
      return json(200, performanceReview(reports, month, reportYesterday()));
    } catch {
      return json(502, {error:'리포트 원본 데이터를 불러오지 못했습니다'});
    }
  }
  const importingHistory = pathname === '/api/work-history/import';
  if (pathname === '/api/work-history' || importingHistory) {
    if (importingHistory && auth.user(request) !== 'emnet') return json(403, { error: '이엠넷 계정만 업로드할 수 있습니다.' });
    if (importingHistory && request.method !== 'POST') return json(405, {});
    const file = join(creativeDataRoot, 'work-history.json');
    const method = request.method;
    if (!['GET', 'POST', 'PUT', 'DELETE'].includes(method)) return json(405, {});
    let body;
    if (method !== 'GET') {
      try { body = await readJsonBody(request, importingHistory ? 2000000 : 40000); }
      catch { return json(400, { error: '입력 내용을 확인해 주세요.' }); }
      if (!body || typeof body !== 'object') return json(400, {});
    }
    try {
      const items = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
      if (method === 'GET') return json(200, items);
      const beforeCount = items.length;
      const index = items.findIndex(item => item.id === body.id);
      if (method !== 'POST' && (index < 0 || items[index].version !== body.version)) {
        return json(409, { error: '다른 곳에서 변경된 업무입니다. 새로고침 후 다시 시도해 주세요.' });
      }
      if (method === 'DELETE') items.splice(index, 1);
      else {
        const records = importingHistory ? body.records : [body];
        if (!Array.isArray(records) || !records.length || records.length > 100) {
          return json(400, { error: '한 번에 1~100건까지 등록할 수 있습니다.' });
        }
        const additions = [];
        for (const record of records) {
          const { date, stage, due, subject, memo } = record ?? {};
          const brand = record?.brand ?? (method === 'PUT' ? items[index].brand : undefined);
          if (brand !== undefined && !['공통','BY','BK'].includes(brand)) return json(400, { error: '브랜드를 확인해 주세요.' });
          if (typeof date !== 'string' || !isCalendarDate(date) || typeof due !== 'string' ||
              (due && !isCalendarDate(due)) || !['요청', '완료', '추후 확인'].includes(stage) ||
              typeof subject !== 'string' || !subject.trim() || subject.length > 120 ||
              typeof memo !== 'string' || memo.length > 5000) {
            return json(400, { error: '업무일, 상태, 제목과 메모를 확인해 주세요.' });
          }
          const item = { id: method === 'POST' ? randomUUID() : body.id, version: randomUUID(),
            brand, date, stage, due, subject: subject.trim(), memo: memo.trim() };
          if (importingHistory && [...items, ...additions].some(row => row.date === date && row.memo === item.memo)) continue;
          if (method === 'POST') additions.push(item);
          else items[index] = item;
        }
        items.unshift(...additions);
      }
      mkdirSync(creativeDataRoot, { recursive: true });
      writeFileSync(file + '.tmp', JSON.stringify(items), 'utf8');
      renameSync(file + '.tmp', file);
      if (importingHistory) return json(200, {items, added:items.length - beforeCount});
      return json(200, items);
    } catch { return json(500, { error: '업무 기록을 읽거나 저장하지 못했습니다.' }); }
  }
  const dailyReportFile = dailyReportFiles.get(pathname);
  if (dailyReportFile) {
    const method = request.method;
    if (!['GET', 'POST', 'PUT', 'DELETE'].includes(method)) {
      json(405, { error: '허용되지 않은 요청입니다.' });
      return;
    }
    const params = new URL(request.url, 'http://localhost').searchParams;
    const date = params.get('date');
    const requestedPage = method === 'GET' ? params.get('page') : null;
    const business = params.get('business') ?? 'all';
    const campaign = params.get('campaign')?.trim() || 'all';
    if (!isCalendarDate(date) || !['all', 'MKT', 'PERF'].includes(business) || campaign.length > 200) {
      json(400, { error: '게시 날짜와 게시판 구분을 확인해 주세요.' });
      return;
    }
    if (requestedPage !== null && (!/^[1-9]\d*$/.test(requestedPage) || !Number.isSafeInteger(Number(requestedPage)))) {
      json(400, { error: '게시판 페이지 번호를 확인해 주세요.' });
      return;
    }
    const id = params.get('id');
    const editingNotes = method === 'PUT' && !id;
    let title, content;
    let newDate = date;
    if (method === 'POST' || method === 'PUT') {
      let body;
      try { body = await readJsonBody(request, 48 * 1024); }
      catch { json(400, { error: '게시글 내용을 확인해 주세요.' }); return; }
      if (method === 'PUT' && id && body?.newDate !== undefined) {
        newDate = body.newDate;
        if (typeof newDate !== 'string' || !isCalendarDate(newDate)) {
          json(400, { error: '변경할 게시 날짜를 확인해 주세요.' });
          return;
        }
      }
      title = typeof body?.title === 'string' ? body.title.trim() : '';
      content = typeof body?.content === 'string' ? body.content.trim() : null;
      if (content === null || content.length > 10000 || (!editingNotes && (!content || !title || title.length > 100))) {
        json(400, { error: '제목과 본문 길이를 확인해 주세요.' });
        return;
      }
    }
    try {
      const reports = existsSync(dailyReportFile) ? JSON.parse(readFileSync(dailyReportFile, 'utf8')) : {};
      const scopeKey = (unit, reportDate = date) => unit === 'all' && campaign === 'all' ? reportDate : JSON.stringify([reportDate, unit, campaign]);
      const postKey = scopeKey(business);
      const notesKey = scopeKey('all');
      const report = reports[postKey] ?? { notes: '', posts: [] };
      const campaignReport = postKey === notesKey ? report : reports[notesKey] ?? { notes: '', posts: [] };
      if (requestedPage !== null) {
        const datedReports = Object.keys(reports)
          .map(key => ({ key, date: key.startsWith('[') ? JSON.parse(key)[0] : key }))
          .filter(entry => isCalendarDate(entry.date) && entry.key === scopeKey(business, entry.date))
          .sort((left, right) => right.date.localeCompare(left.date));
        const posts = datedReports.flatMap(({ key, date }) =>
          [...reports[key].posts].reverse().map(post => ({ ...post, date })));
        const pageCount = Math.max(1, Math.ceil(posts.length / dailyBoardPageSize));
        const page = Math.min(Number(requestedPage), pageCount);
        const start = (page - 1) * dailyBoardPageSize;
        json(200, {
          posts: posts.slice(start, start + dailyBoardPageSize),
          notes: campaignReport.notes,
          scope: { business, campaign },
          pagination: { page, pageCount, total: posts.length },
        });
        return;
      }
      if (method !== 'GET') {
        if (method === 'POST') {
          if (report.posts.length >= dailyPostLimit) {
            json(409, { error: '선택한 날짜와 탭에 데일리리포트를 4개까지 작성할 수 있습니다.' });
            return;
          }
          report.posts.push({ id: randomUUID(), title, content });
        } else if (editingNotes) {
          campaignReport.notes = content;
        } else {
          const index = report.posts.findIndex(post => post.id === id);
          if (index < 0) { json(404, { error: '게시글을 찾을 수 없습니다.' }); return; }
          if (method === 'DELETE') {
            report.posts.splice(index, 1);
          } else if (newDate === date) {
            report.posts[index] = { id, title, content };
          } else {
            const destinationKey = scopeKey(business, newDate);
            const destination = reports[destinationKey] ?? { notes: '', posts: [] };
            if (destination.posts.length >= dailyPostLimit) {
              json(409, { error: '변경할 날짜와 탭에 데일리리포트가 이미 4개 있습니다.' });
              return;
            }
            destination.posts.push({ id, title, content });
            reports[destinationKey] = destination;
            report.posts.splice(index, 1);
          }
        }
        const key = editingNotes ? notesKey : postKey;
        const updated = editingNotes ? campaignReport : report;
        if (updated.notes || updated.posts.length) reports[key] = updated;
        else delete reports[key];
        mkdirSync(creativeDataRoot, { recursive: true });
        const draftFile = dailyReportFile + '.tmp';
        writeFileSync(draftFile, JSON.stringify(reports, null, 2), 'utf8');
        renameSync(draftFile, dailyReportFile);
      }
      json(method === 'POST' ? 201 : 200, { posts: report.posts, notes: campaignReport.notes, scope: { business, campaign }, limit: dailyPostLimit });
    } catch (error) {
      console.error(`Daily report storage error (${pathname}):`, error.code ?? error.name);
      json(500, { error: '게시글을 불러오거나 저장하지 못했습니다.' });
    }
    return;
  }
  if (pathname === '/api/campaign-question') {
    if (request.method !== 'POST') {
      json(405, { error: '허용되지 않은 요청입니다.' });
      return;
    }
    let body;
    try { body = await readJsonBody(request, 4096); }
    catch { json(400, { error: '질문을 확인해 주세요.' }); return; }
    const question = typeof body?.question === 'string' ? body.question.trim() : '';
    if (!question || question.length > 500) {
      json(400, { error: '질문은 1~500자로 입력해 주세요.' });
      return;
    }
    try {
      if (!isCampaignRevenueComparison(question)) {
        const latestDate = reportYesterday();
        const records = await getReportRecords();
        const mediaNames = reportMediaCatalog(records);
        let lookup = parseMediaQuestion(question, latestDate, mediaNames);
        if (!lookup && process.env.OPENAI_API_KEY) {
          try {
            lookup = await resolveMediaQuestion(question, latestDate, {
              apiKey: process.env.OPENAI_API_KEY,
              model: process.env.OPENAI_REPORT_MODEL || undefined,
              mediaNames,
            });
          } catch {
            json(502, { error: 'GPT 질문 해석을 완료하지 못했습니다. “어제 네이버 SA 광고비 얼마야?”처럼 기간과 지표를 입력해 보세요.' });
            return;
          }
        }
        if (!lookup || lookup.clarification) {
          json(200, { clarification: lookup?.clarification ?? mediaQuestionHelp });
          return;
        }
        const result = reportMediaSnapshot(records, lookup);
        json(200, { type: 'snapshot', ...result });
        return;
      }
      const report = await getWorkbookCampaignReport(await getCampaignFilters());
      const parsed = parseCampaignQuestion(question, {
        campaigns: reportOptions(report).campaigns,
        selectedCampaign: body.selectedCampaign,
        latestDate: reportYesterday(),
      });
      if (parsed.clarification) {
        json(200, { clarification: parsed.clarification });
        return;
      }
      json(200, { scope: parsed, results: compareCampaignRevenue(report, parsed) });
    } catch (error) {
      console.error('Campaign question data request failed:', error.name);
      json(502, { error: '성과 데이터를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.' });
    }
    return;
  }
  if (pathname === '/api/account') {
    const user = auth.user(request);
    if (request.method === 'GET') { json(200, { username: accounts.find(user)?.username, canImportHistory: user === 'emnet' }); return; }
    if (request.method !== 'POST') { json(405, { error: '허용되지 않은 요청입니다.' }); return; }
    if (!auth.allowed(request.socket.remoteAddress)) { json(429, { error: '잠시 후 다시 시도해 주세요.' }); return; }
    try {
      const body = await readJsonBody(request, 4096);
      accounts.update(user, body.currentPassword, body.username, body.password);
      auth.revoke(user);
      response.setHeader('Set-Cookie', cookie('', 0));
      json(200, { ok: true });
    } catch (error) { json(400, { error: error.message }); }
    return;
  }
  if (pathname.startsWith('/api/campaign-creative-image/')) {
    const filename = pathname.slice('/api/campaign-creative-image/'.length);
    const imagePath = creativePreviewFilename.test(filename)
      ? previewRoots.map(dir => join(dir, filename)).find(path => existsSync(path)) ?? join(autoPreviewRoot, filename)
      : '';
    if (!creativePreviewFilename.test(filename) || !existsSync(imagePath) || !statSync(imagePath).isFile()) {
      json(404, { error: '소재 이미지를 찾을 수 없습니다.' });
      return;
    }
    response.writeHead(200, {
      'Content-Type': filename.endsWith('.png') ? 'image/png' : 'image/jpeg',
    });
    createReadStream(imagePath).pipe(response);
    return;
  }
  if (pathname === '/api/campaign-creative-performance') {
    const params = new URL(request.url, 'http://localhost').searchParams;
    const campaign = params.get('campaign');
    const creativeCampaign = isBagCampaign(campaign) ? 'WinterKids' : campaign;
    const deck = creativeDecks.get(creativeCampaign);
    if (!deck) {
      json(200, { rows: [], sourceUrl: null });
      return;
    }
    const startDate = params.get('start');
    const endDate = params.get('end');
    if (!isCalendarDate(startDate) || !isCalendarDate(endDate) || startDate > endDate) {
      json(400, { error: '조회 기간이 올바르지 않습니다.' });
      return;
    }
    try {
      const report = reportForBrand(await getWorkbookCampaignReport(await getCampaignFilters()), params.get('brand'));
      const business = params.get('business') || 'all';
      const mediaAdTypes = (params.get('media') ?? '').split(',').filter(Boolean);
      const rows = reportCampaignCreatives(report, { campaign, business, mediaAdTypes, startDate, endDate: [endDate, reportYesterday()].sort()[0] });
      const catalogs = previewRoots.map(dir => {
        const path = join(dir, 'manifest.json');
        return { dir, index: existsSync(path) ? JSON.parse(readFileSync(path, 'utf8'))[creativeCampaign] : null };
      });
      const reports = Array.isArray(deck) ? deck : [{ label: '게재보고서', id: deck }];
      const sources = reports.map(({ label, id }) => ({ label, url: 'https://docs.google.com/presentation/d/' + id + '/edit' }));
      const filenames = new Map();
      for (const row of rows) {
        for (const { dir, index } of catalogs) {
          const media = index?.[row.tab];
          const file = media && Object.hasOwn(media, row.adName) ? media[row.adName] : '';
          if (creativePreviewFilename.test(file) && existsSync(join(dir, file))) {
            filenames.set(row, file);
            break;
          }
        }
      }
      const missing = rows.filter(row => !filenames.has(row));
      if (missing.length) {
        const matches = await lookupPreviews(reports.map(report => report.id), missing);
        for (const [row, match] of matches) {
          try {
            mkdirSync(autoPreviewRoot, { recursive: true });
            const path = join(autoPreviewRoot, match.image);
            if (!existsSync(path)) writeFileSync(path, match.data);
            filenames.set(row, match.image);
          } catch {
            console.warn('소재 미리보기 저장 실패');
          }
        }
      }
      json(200, {
        sourceUrl: sources[0].url,
        sources,
        rows: rows.map(row => {
          const filename = filenames.get(row);
          return { ...row, imageUrl: creativePreviewFilename.test(filename) ? '/api/campaign-creative-image/' + filename : null };
        }),
      });
    } catch (error) {
      console.error('Campaign creative performance error:', error.message);
      json(502, { error: '소재 성과를 불러오지 못했습니다.' });
    }
    return;
  }
  if (pathname === '/api/campaign-creatives') {
    const url = new URL(request.url, `http://${request.headers.host}`);
    if (request.method === 'GET') {
      const campaign = url.searchParams.get('campaign')?.trim();
      if (!campaign || campaign === 'all') {
        response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ error: '캠페인을 먼저 선택해 주세요.' }));
        return;
      }
      const creatives = readCreativeMetadata().filter(item => item.campaign === campaign);
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ campaign, creatives }));
      return;
    }
    if (request.method === 'PATCH') {
      try {
        const body = await readJsonBody(request, 64 * 1024);
        const id = String(body.id ?? '').trim();
        const campaign = String(body.campaign ?? '').trim();
        const media = String(body.media ?? '').trim();
        const label = String(body.label ?? '').trim();
        const creativeType = String(body.creativeType ?? '').trim();
        if (!/^[0-9a-f-]{36}$/.test(id) || !campaign || campaign === 'all') throw new Error('수정할 소재 정보가 올바르지 않습니다.');
        if (!media || !label || !['영상', '배너'].includes(creativeType)) throw new Error('매체, 소재 라벨, 소재 유형을 모두 입력해 주세요.');
        if (media.length > 80 || label.length > 120) throw new Error('입력한 텍스트가 너무 깁니다.');
        const filters = await getCampaignFilters();
        if (!getAvailableMedia(filters.filterRows, campaign, 'all').includes(media)) throw new Error('선택한 캠페인에 포함된 매체만 지정할 수 있습니다.');
        const creatives = readCreativeMetadata();
        const index = creatives.findIndex(item => item.id === id && item.campaign === campaign);
        if (index < 0) {
          response.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ error: '수정할 소재를 찾지 못했습니다.' }));
          return;
        }
        creatives[index] = { ...creatives[index], media, label, creativeType, updatedAt: new Date().toISOString() };
        saveCreativeMetadata(creatives);
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ creative: creatives[index] }));
      } catch (error) {
        response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ error: error.message }));
      }
      return;
    }
    if (request.method === 'DELETE') {
      const campaign = url.searchParams.get('campaign')?.trim();
      const id = url.searchParams.get('id')?.trim();
      if (!campaign || campaign === 'all' || !/^[0-9a-f-]{36}$/.test(id ?? '')) {
        response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ error: '삭제할 소재 정보가 올바르지 않습니다.' }));
        return;
      }
      try {
        const creatives = readCreativeMetadata();
        const creative = creatives.find(item => item.id === id && item.campaign === campaign);
        if (!creative) {
          response.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ error: '삭제할 소재를 찾지 못했습니다.' }));
          return;
        }
        saveCreativeMetadata(creatives.filter(item => item.id !== id));
        const filename = creative.imageUrl.split('/').pop();
        if (/^[0-9a-f-]{36}\.(png|jpg|webp|gif)$/.test(filename ?? '')) {
          const imagePath = join(creativeImageRoot, filename);
          if (existsSync(imagePath)) unlinkSync(imagePath);
        }
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ deletedId: id }));
      } catch (error) {
        response.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ error: `소재 삭제 중 오류가 발생했습니다. ${error.message}` }));
      }
      return;
    }
    if (request.method === 'POST') {
      try {
        const body = await readJsonBody(request);
        const campaign = String(body.campaign ?? '').trim();
        const media = String(body.media ?? '').trim();
        const label = String(body.label ?? '').trim();
        const creativeType = String(body.creativeType ?? '').trim();
        const imageData = String(body.imageData ?? '');
        if (!campaign || campaign === 'all') throw new Error('캠페인을 먼저 선택해 주세요.');
        if (!media || !label || !['영상', '배너'].includes(creativeType)) throw new Error('매체, 소재 라벨, 소재 유형을 모두 입력해 주세요.');
        if (campaign.length > 200 || media.length > 80 || label.length > 120) throw new Error('입력한 텍스트가 너무 깁니다.');
        const filters = await getCampaignFilters();
        if (!getAvailableMedia(filters.filterRows, campaign, 'all').includes(media)) throw new Error('선택한 캠페인에 포함된 매체만 등록할 수 있습니다.');
        const match = imageData.match(/^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/);
        if (!match) throw new Error('PNG, JPG, WEBP, GIF 이미지만 업로드할 수 있습니다.');
        const image = Buffer.from(match[2], 'base64');
        if (!image.length || image.length > 8 * 1024 * 1024) throw new Error('이미지는 최대 8MB까지 업로드할 수 있습니다.');
        const extension = match[1] === 'jpeg' ? 'jpg' : match[1];
        const id = randomUUID();
        const filename = `${id}.${extension}`;
        mkdirSync(creativeImageRoot, { recursive: true });
        writeFileSync(join(creativeImageRoot, filename), image);
        const creative = { id, campaign, media, label, creativeType, imageUrl: `/creative-assets/${filename}`, uploadedAt: new Date().toISOString() };
        const creatives = readCreativeMetadata();
        creatives.push(creative);
        saveCreativeMetadata(creatives);
        response.writeHead(201, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ creative }));
      } catch (error) {
        response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ error: error.message }));
      }
      return;
    }
    response.writeHead(405, { Allow: 'GET, POST, PATCH, DELETE' });
    response.end();
    return;
  }
  if (pathname.startsWith('/creative-assets/')) {
    const filename = pathname.slice('/creative-assets/'.length);
    const filePath = normalize(join(creativeImageRoot, filename));
    if (!/^[0-9a-f-]{36}\.(png|jpg|webp|gif)$/.test(filename) || !filePath.startsWith(creativeImageRoot) || !existsSync(filePath) || !statSync(filePath).isFile()) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Not found');
      return;
    }
    response.writeHead(200, { 'Content-Type': contentTypes[extname(filePath)] ?? 'application/octet-stream', 'Cache-Control': 'public, max-age=86400' });
    createReadStream(filePath).pipe(response);
    return;
  }
  const scope = gaScope(new URL(request.url, 'http://localhost').searchParams);
  if (!scope && ['/api/overview-metrics','/api/ga-detail','/api/ga-purchase-campaigns','/api/ga-session-segments'].includes(pathname)) {
    json(400, {error:'GA 캠페인과 브랜드 조합을 확인해 주세요.'});
    return;
  }
  if (pathname === '/api/overview-metrics') {
    const url = new URL(request.url, `http://${request.headers.host}`);
    const requestedBusiness = url.searchParams.get('business') || 'all';
    const business = ['all', 'MKT', 'PERF'].includes(requestedBusiness) ? requestedBusiness : 'all';
    const useGaTotalRevenue = url.searchParams.get('revenueSource') === 'ga4';
    const startDate = url.searchParams.get('start');
    const endDate = url.searchParams.get('end');
    const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '');
    if (!validDate(startDate) || !validDate(endDate)) {
      response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ error: '조회 기간이 올바르지 않습니다.' }));
      return;
    }
    try {
      const period = { business, startDate, endDate };
      const result = useGaTotalRevenue
        ? await getOverviewMetrics({ scope, ...period, useGaTotalRevenue })
        : reportOverview(await getReportRecords(), period);
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ business, startDate, endDate, ...result }));
    } catch (error) {
      console.error(`Overview metrics error: ${error.message}`);
      response.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ error: error.message }));
    }
    return;
  }
  if (pathname === '/api/media-product-report') {
    const url = new URL(request.url, `http://${request.headers.host}`);
    const requestedBusiness = url.searchParams.get('business') || 'all';
    const business = ['all', 'MKT', 'PERF'].includes(requestedBusiness) ? requestedBusiness : 'all';
    const startDate = url.searchParams.get('start');
    const endDate = url.searchParams.get('end');
    const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '');
    if (!validDate(startDate) || !validDate(endDate)) {
      response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ error: '조회 기간이 올바르지 않습니다.' }));
      return;
    }
    try {
      const result = reportMediaProducts(await getReportRecords(), { business, startDate, endDate });
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ business, startDate, endDate, ...result }));
    } catch (error) {
      console.error(`Media product report error: ${error.message}`);
      response.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ error: error.message }));
    }
    return;
  }
  if (pathname === '/api/ga-session-segments') {
    if (request.method !== 'GET') { json(405, { error: '허용되지 않은 요청입니다.' }); return; }
    const params = new URL(request.url, 'http://localhost').searchParams;
    const startDate = params.get('start');
    const endDate = params.get('end');
    const isDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') &&
      new Date(value).toJSON()?.slice(0, 10) === value;
    if (!isDate(startDate) || !isDate(endDate) || startDate > endDate) {
      json(400, { error: '조회 기간의 시작일과 종료일을 확인해 주세요.' });
      return;
    }
    try {
      json(200, await getGaSessionSegments({ scope, startDate, endDate }));
    } catch (error) {
      json(502, { error: error.message });
    }
    return;
  }
  if (pathname === '/api/ga-purchase-campaigns') {
    const url = new URL(request.url, `http://${request.headers.host}`);
    const requestedBusiness = url.searchParams.get('business') || 'all';
    const business = ['all', 'MKT', 'PERF'].includes(requestedBusiness) ? requestedBusiness : 'all';
    const startDate = url.searchParams.get('start');
    const endDate = url.searchParams.get('end');
    const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '');
    if (!validDate(startDate) || !validDate(endDate)) {
      response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ error: '조회 기간이 올바르지 않습니다.' }));
      return;
    }
    try {
      const campaigns = await getGaPurchaseCampaigns({ scope, business, startDate, endDate });
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ business, startDate, endDate, campaigns }));
    } catch (error) {
      console.error(`GA purchase campaigns error: ${error.message}`);
      response.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ error: error.message }));
    }
    return;
  }
  if (pathname === '/api/ga-detail') {
    const url = new URL(request.url, `http://${request.headers.host}`);
    const requestedBusiness = url.searchParams.get('business') || 'all';
    const business = ['all', 'MKT', 'PERF'].includes(requestedBusiness) ? requestedBusiness : 'all';
    const useGaTotalRevenue = url.searchParams.get('revenueSource') === 'ga4';
    const startDate = url.searchParams.get('start');
    const endDate = url.searchParams.get('end');
    const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '');
    if (!validDate(startDate) || !validDate(endDate)) {
      response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ error: '조회 기간이 올바르지 않습니다.' }));
      return;
    }
    try {
      const rows = await getGaDetailData({ scope, business, startDate, endDate, useGaTotalRevenue });
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ business, startDate, endDate, rows }));
    } catch (error) {
      console.error(`GA detail error: ${error.message}`);
      response.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ error: error.message }));
    }
    return;
  }
  if (pathname === '/api/campaigns' || pathname === '/api/test-report-campaigns') {
    const brand = pathname === '/api/campaigns' ? new URL(request.url, 'http://localhost').searchParams.get('brand') : null;
    try {
      const filters = await getCampaignFilters();
      const splitBags = new URL(request.url, 'http://localhost').searchParams.get('mix') !== '1';
      const report = reportForBrand(await getWorkbookCampaignReport(filters), brand, { splitBags });
      const { campaigns, mediaAdTypes, filterRows } = reportOptions(report);
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ campaigns, mediaAdTypes, filterRows, skippedTabs: report.skippedTabs }));
    } catch (error) {
      console.error(`Campaign sheet error: ${error.message}`);
      response.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ error: error.message }));
    }
    return;
  }
  if (pathname === '/api/campaign-media-metrics' || pathname === '/api/test-report-metrics') {
    const url = new URL(request.url, `http://${request.headers.host}`);
    const campaign = url.searchParams.get('campaign')?.trim() || 'all';
    const requestedBusiness = url.searchParams.get('business') || 'all';
    const testMode = pathname === '/api/test-report-metrics';
    const businesses = ['all', 'MKT', 'PERF', '미분류'];
    const business = businesses.includes(requestedBusiness) ? requestedBusiness : 'all';
    const startDate = url.searchParams.get('start');
    const endDate = url.searchParams.get('end');
    const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '');
    if (!validDate(startDate) || !validDate(endDate)) {
      response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ error: '조회 기간이 올바르지 않습니다.' }));
      return;
    }
    try {
      const filters = await getCampaignFilters();
      const report = reportForBrand(await getWorkbookCampaignReport(filters), testMode ? null : url.searchParams.get('brand'));
      const availableMedia = getAvailableMedia(reportOptions(report).filterRows, campaign, business);
      const mediaAdTypes = (url.searchParams.get('media') ?? '').split(',').filter(value => availableMedia.includes(value));
      const cutoff = reportYesterday();
      const options = {
        campaign, business, mediaAdTypes, startDate, endDate: endDate < cutoff ? endDate : cutoff, includeWeeklyGa: !testMode,
      };
      const performance = reportSummary(testMode ? report : withSalesMonthlyPlans(report, options, filters.filterRows), options);
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      const yoy = getCampaignYoy(filters.yoyRows, campaign);
      response.end(JSON.stringify({ campaign, business, mediaAdTypes, startDate, endDate, ...performance, yoy, skippedTabs: report.skippedTabs }));
    } catch (error) {
      console.error(`Campaign media metrics error: ${error.message}`);
      response.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ error: error.message }));
    }
    return;
  }
  if (pathname === '/api/campaign-media-mix') {
    const url = new URL(request.url, `http://${request.headers.host}`);
    const campaign = url.searchParams.get('campaign')?.trim() || 'all';
    try {
      const filters = await getCampaignFilters();
      const table = selectMediaMixColumns(filters.mediaMixTable ?? { headers: [], rows: [] }, [
        '사업부', 'KPI', 'Media - AD Type', '비고', '소재', 'Type', '시작 일', '종료 일', 'Budget', '성/연령', 'Targeting',
        'Imps', 'Click', 'View', 'CPM', 'CPC', 'CPV', 'CTR', 'VTR', '구매', '매출액', 'CVR', 'ROAS',
      ]);
      const brand = url.searchParams.get('brand');
      const business = url.searchParams.get('business') || 'all';
      const media = url.searchParams.get('media');
      const mediaAdTypes = media === null ? null : new Set(media.split(',').filter(Boolean));
      const businessColumn = table.headers.indexOf('사업부');
      const mediaColumn = table.headers.indexOf('Media - AD Type');
      const campaigns = ['BY', 'BK'].includes(brand)
        ? new Set(reportOptions(reportForBrand(await getWorkbookCampaignReport(filters), brand, { splitBags: false })).campaigns) : null;
      const reference = url.searchParams.get('end');
      const plans = selectMixMonth(table, isCalendarDate(reference) ? reference : null);
      const rows = plans.filter(row => (campaign === 'all' || row.campaign === campaign)
        && (!campaigns || campaigns.has(row.campaign))
        && (business === 'all' || row.values[businessColumn] === business)
        && (!mediaAdTypes || mediaAdTypes.has(row.values[mediaColumn]))).map(row => row.values);
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ campaign, headers: table.headers, rows }));
    } catch (error) {
      console.error(`Campaign media mix error: ${error.message}`);
      response.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ error: error.message }));
    }
    return;
  }
  if (pathname === '/api/campaign-media-table' || pathname === '/api/test-report-media-table') {
    const url = new URL(request.url, `http://${request.headers.host}`);
    const campaign = url.searchParams.get('campaign')?.trim() || 'all';
    const testMode = pathname === '/api/test-report-media-table';
    const startDate = testMode ? null : url.searchParams.get('start');
    const endDate = testMode ? null : url.searchParams.get('end');
    if ((startDate !== null || endDate !== null) && (!isCalendarDate(startDate) || !isCalendarDate(endDate) || startDate > endDate)) {
      response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ error: '조회 기간이 올바르지 않습니다.' }));
      return;
    }
    try {
      const filters = await getCampaignFilters();
      const brand = testMode ? null : url.searchParams.get('brand');
      const daily = url.searchParams.get('daily') === '1';
      const report = reportForBrand(await getWorkbookCampaignReport(filters), brand);
      const campaignNames = ['BY', 'BK'].includes(brand) ? new Set(reportOptions(report).campaigns) : null;
      const business = testMode ? 'all' : url.searchParams.get('business') || 'all';
      const media = testMode ? null : url.searchParams.get('media');
      const splitConversions = url.searchParams.get('splitConversions') === '1';
      const cumulative = !testMode && url.searchParams.get('cumulative') === '1';
      const cutoff = reportYesterday();
      const options = {
        campaign, business, mediaAdTypes: media === null ? null : media.split(',').filter(Boolean),
        startDate: startDate ?? '', endDate: endDate && endDate < cutoff ? endDate : cutoff,
        mediaHistory: (filters.historyRows ?? []).filter(row => !campaignNames || campaignNames.has(row.campaign)),
        useGaConversions: !testMode && !splitConversions, combineBusinesses: !testMode, cumulative,
      };
      const result = brand === 'BY' && daily
        ? reportByDailyTable(report, options, filters.filterRows)
        : reportMediaTable(testMode ? report : withSalesMonthlyPlans(report, options, filters.filterRows), options);
      result.skippedTabs = report.skippedTabs;
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify(result));
    } catch (error) {
      console.error(`Campaign media table error: ${error.message}`);
      response.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ error: error.message }));
    }
    return;
  }
  const requestedPath = pathname === '/' ? 'index.html' : pathname === '/login' ? 'login.html' : pathname.slice(1);
  const publicAssets = /^assets\/[a-zA-Z0-9_-]+\.(png|jpg|jpeg|svg|webp|gif)$/.test(requestedPath);
  const frontendFiles = new Set(['index.html', 'login.html', 'styles.css', 'account.css', 'account.js', 'app.js', 'work-history.js', 'metrics.js', 'campaign-filters.js', 'date-ranges.js', 'campaign-chat.js', 'ga-campaign.js', 'report-export.js', 'node_modules/fflate/esm/browser.js', 'by-daily-board.js']);
  if (!frontendFiles.has(requestedPath) && !publicAssets) { response.writeHead(404); response.end('Not found'); return; }
  const filePath = normalize(join(root, requestedPath));

  if (!filePath.startsWith(root) || !existsSync(filePath) || !statSync(filePath).isFile()) {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Not found');
    return;
  }

  response.writeHead(200, {
    'Content-Type': contentTypes[extname(filePath)] ?? 'application/octet-stream',
    'Cache-Control': 'no-store',
  });
  createReadStream(filePath).pipe(response);
});

server.listen(port, host, () => {
  console.log(`Marketing dashboard is running at http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
});
