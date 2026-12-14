const campaignAliases = {
  sales: ['세일즈'],
  stonemaster: ['스톤마스터'],
  invisiblewhite: ['인비저블화이트', '겨울브랜드'],
  diafuse: ['다이아퓨즈'],
  toughshield: ['터프쉴드', '터프실드'],
  skyweb: ['스카이웹'],
  himawsp: ['히마WSP'],
  winterkids: ['윈터키즈'],
};

const normalizeName = value => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const rangePattern = /(?:(?<year>\d{4})[/.-])?(?<month>\d{1,2})[/.-](?<day>\d{1,2})\s*(?:[~∼〜–—-]+|부터)\s*(?:(?:(?<endYear>\d{4})[/.-])?(?<endMonth>\d{1,2})[/.-])?(?<endDay>\d{1,2})(?!\d)/g;
const normalizeDates = text => text.replace(/(\d{4})-(\d{2})-(\d{2})/g, '$1/$2/$3')
  .replace(/(\d{4})\s*년\s*/g, '$1/').replace(/(\d{1,2})\s*월\s*(?=\d)/g, '$1/').replace(/(\d{1,2})\s*일/g, '$1');
const exactDatePattern = /(?<!\d)(?:(\d{4})[/.-])?(\d{1,2})[/.-](\d{1,2})(?!\d)/g;
const mediaAliases = new Map([
  ['네이버 SA', ['naver sa', '네이버 검색광고']],
  ['네이버 GFA', ['naver gfa', 'gfa']],
  ['구글', ['google']],
  ['메타', ['meta']],
  ['크리테오', ['criteo']],
]);
const metricPatterns = [
  ['cost', /광고\s*비(?:용)?|광고\s*지출|집행\s*(?:금액|액|비)|소진\s*(?:금액|액|비)|\bcost\b/i],
  ['clicks', /클릭(?:\s*(?:수|건수))?|\bclicks?\b/i],
  ['purchases', /구매(?:\s*(?:수|건수|건|완료))?|\bpurchases?\b/i],
  ['revenue', /(?:전환\s*)?매출(?:액)?|총수익|\brevenue\b/i],
  ['roas', /\broas\b|로아스/i],
];
export const snapshotMedia = [...mediaAliases.keys()];
export const snapshotMetrics = metricPatterns.map(([name]) => name);
export const mediaQuestionHelp = '“어제 전체 매체 광고비”나 “어제 매체별 클릭·구매·매출·ROAS”처럼 기간과 지표를 알려 주세요. 연결된 시트의 매체 이름도 사용할 수 있어요.';
const gaPattern = /\bGA4?\b|구글\s*애널리틱스/i;
const mediaConversionPattern = /매체\s*(?:구매|매출|ROAS)|(?:구매|매출|ROAS)\s*[(（]\s*매체/i;
const unsupportedSnapshot = /\bMKT\b|\bPERF\b|\bBY\b|\bBK\b|캠페인|일자별/i;
const breakdownPattern = /매체\s*별|각\s*매체(?:별)?/;

function extractMedia(text, mediaNames) {
  const names = new Map();
  for (const name of mediaNames) {
    for (const label of [name, ...(mediaAliases.get(name) ?? [])]) {
      const key = normalizeName(label);
      if (key && !names.has(key)) names.set(key, name);
    }
  }
  if (!names.size) return { media: [], remaining: text };
  const candidates = [...names.keys()].sort((a, b) => b.length - a.length)
    .map(name => [...name].join('[\\s._-]*'));
  const pattern = new RegExp(`(?<![a-z0-9])(?:${candidates.join('|')})(?![a-z0-9])`, 'giu');
  const media = new Set();
  const remaining = text.replace(pattern, match => {
    media.add(names.get(normalizeName(match)));
    return ' ';
  });
  return { media: [...media], remaining };
}

export function isCampaignRevenueComparison(question) {
  return /매출|총수익/.test(question)
    && ([...normalizeDates(question).matchAll(rangePattern)].length > 1 || /비교|대비|증감|증가|감소|상승|하락/.test(question));
}

function calendarDate(year, month, day) {
  const padded = value => String(value).padStart(2, '0');
  const value = String(year) + '-' + padded(month) + '-' + padded(day);
  return Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value ? value : null;
}

function parsePeriod(parts, defaultYear) {
  const startYear = Number(parts.year ?? defaultYear);
  const startMonth = Number(parts.month);
  const endMonth = Number(parts.endMonth ?? startMonth);
  const endYear = Number(parts.endYear ?? (startMonth === 12 && endMonth === 1 ? startYear + 1 : startYear));
  const start = calendarDate(startYear, startMonth, Number(parts.day));
  const end = calendarDate(endYear, endMonth, Number(parts.endDay));
  return start && end && start <= end ? { start, end } : null;
}

export function validateMediaQuestion(query, latestDate, mediaNames = snapshotMedia) {
  if (!query || (query.media !== 'all' && !mediaNames.includes(query.media)) || !Array.isArray(query.metrics) || !query.metrics.length
    || !query.metrics.every(metric => snapshotMetrics.includes(metric)) || !['media', 'ga'].includes(query.basis)) return null;
  const { start, end } = query;
  const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '')
    && calendarDate(...value.split('-').map(Number)) === value;
  if (!validDate(start) || !validDate(end) || start > end) return { clarification: '조회 기간의 시작일과 종료일을 확인해 주세요.' };
  if (end > latestDate) return { clarification: `성과는 ${latestDate}까지 조회할 수 있어요.` };
  return {
    media: query.media, basis: query.basis, start, end, metrics: [...new Set(query.metrics)],
    ...(query.breakdown === true && query.media === 'all' && { breakdown: true }),
  };
}

export function parseMediaQuestion(question, latestDate, mediaNames = snapshotMedia) {
  const requested = metricPatterns.filter(([, pattern]) => pattern.test(question)).map(([name]) => name);
  const metrics = requested.length || !/매체\s*(?:별\s*)?(?:데이터|실적|성과)/.test(question) ? requested : snapshotMetrics;
  if (!metrics.length) return null;
  if (unsupportedSnapshot.test(question)) return { clarification: '단일 기간은 매체 단위로 조회할 수 있어요. 캠페인 비교는 “Sales 11/1~15, 11/16~30 매체·GA 매출 비교”처럼 물어보세요.' };
  const basis = gaPattern.test(question) ? 'ga' : 'media';
  if (basis === 'ga' && mediaConversionPattern.test(question)) return { clarification: '한 기간의 조회에서는 매체 또는 GA 중 하나의 전환 기준을 선택해 주세요.' };
  const dates = normalizeDates(question);
  const year = Number(latestDate.slice(0, 4));
  const shift = days => new Date(Date.parse(latestDate) + days * 86400000).toISOString().slice(0, 10);
  let remaining = dates;
  let period;
  const ranges = [...dates.matchAll(rangePattern)];
  if (ranges.length > 1) return null;
  if (ranges.length === 1) {
    remaining = remaining.replace(ranges[0][0], ' ');
    period = parsePeriod(ranges[0].groups, year);
  } else {
    const singles = [...dates.matchAll(exactDatePattern)];
    if (singles.length > 1) return null;
    if (singles.length === 1) {
      const [token, dateYear, month, day] = singles[0];
      remaining = remaining.replace(token, ' ');
      const selected = calendarDate(Number(dateYear ?? year), Number(month), Number(day));
      period = { start: selected, end: selected };
    } else {
      const relative = question.match(/어제|그제|오늘|지난\s*[1-9]\d?일|최근\s*[1-9]\d?일/);
      if (!relative) return null;
      remaining = remaining.replace(normalizeDates(relative[0]), ' ');
      const days = relative[0].match(/\d+/);
      const start = days ? shift(1 - Number(days[0])) : shift(relative[0] === '그제' ? -1 : relative[0] === '오늘' ? 1 : 0);
      period = { start, end: days ? latestDate : start };
    }
  }
  const breakdown = breakdownPattern.test(remaining);
  const matched = extractMedia(remaining.replace(gaPattern, ' '), mediaNames);
  if (matched.media.length > 1) return null;
  remaining = matched.remaining;
  for (const [, pattern] of metricPatterns) remaining = remaining.replace(pattern, ' ');
  remaining = remaining.replace(breakdownPattern, ' ').replace(/(?:전체|모든|전)\s*매체|매체\s*전체|매체|기준|얼마(?:야|예요|인지)?|몇\s*건|알려\s*(?:줘|주세요)|보여\s*(?:줘|주세요)|어떻게\s*돼|나왔어|나왔나요|부탁해|각각|그리고|하고|이랑|랑|도|은|는|의|와|과|까지|데이터|성적|실적|성과|합계|전부|모두|[\s,?!.·%/()（）]/g, '');
  if (remaining) return null;
  return validateMediaQuestion({ media: matched.media[0] ?? 'all', basis, metrics, breakdown, ...period }, latestDate, mediaNames);
}

export function parseCampaignQuestion(question, { campaigns, selectedCampaign, latestDate }) {
  if (!/매출|총수익/.test(question)) return { clarification: '매체 매출이나 GA 매출을 두 기간으로 비교할 수 있어요. 예를 들어 “Sales 11/1~15, 11/16~30 매체·GA 매출이 감소한 매체는?”처럼 물어보세요.' };
  const name = normalizeName(question);
  const matching = campaigns.filter(campaign => {
    const key = normalizeName(campaign);
    const aliases = Object.hasOwn(campaignAliases, key) ? campaignAliases[key] : [];
    return [key, ...aliases.map(normalizeName)].some(alias => name.includes(alias));
  });
  if (matching.length > 1) return { clarification: '한 번에 캠페인 하나씩 비교할 수 있어요. 비교할 캠페인을 하나만 입력해 주세요.' };
  const campaign = matching[0] ?? (name.includes('전체캠페인') ? 'all' : campaigns.find(item => item === selectedCampaign));
  if (!campaign) return { clarification: '비교할 캠페인 이름을 함께 입력해 주세요. 전체를 보려면 “전체 캠페인”이라고 입력하면 됩니다.' };

  const dates = normalizeDates(question);
  const ranges = [...dates.matchAll(rangePattern)];
  if (ranges.length !== 2) return { clarification: '비교할 두 기간을 “11/1~15, 11/16~30” 형식으로 입력해 주세요. 다른 연도라면 “2025/11/1~15”처럼 연도도 적어 주세요.' };
  const year = ranges[0].groups.year ?? ranges[1].groups.year
    ?? new Date(Date.parse(latestDate) + 86400000).getUTCFullYear();
  const [previous, current] = ranges.map(match => parsePeriod(match.groups, year));
  if (!previous || !current) return { clarification: '기간에 유효하지 않은 날짜가 있거나 시작일과 종료일이 뒤바뀌었어요. 두 기간을 다시 입력해 주세요.' };
  if (previous.end > latestDate || current.end > latestDate) {
    return { clarification: '성과는 ' + latestDate + '까지 조회할 수 있어요. 두 기간의 종료일을 확인해 주세요.' };
  }

  const ga = /GA\s*(?:매출|총수익)|(?:매출|총수익)\s*[\(（]\s*GA/i.test(question);
  const media = /매체\s*(?:매출|총수익)|(?:매출|총수익)\s*[\(（]\s*매체|매체\s*[,/·와과랑및]\s*GA\s*(?:매출|총수익)/i.test(question);
  const metrics = ga === media ? ['revenue', 'gaRevenue'] : ga ? ['gaRevenue'] : ['revenue'];
  const direction = /감소|하락|줄어|줄었|떨어|낮아/.test(question) ? 'decrease'
    : /증가|상승|늘어|늘었|오른|높아/.test(question) ? 'increase' : 'all';
  return { campaign, previous, current, metrics, direction };
}
