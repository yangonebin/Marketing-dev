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

  const dates = question.replace(/(\d{4})\s*년\s*/g, '$1/').replace(/(\d{1,2})\s*월\s*(?=\d)/g, '$1/').replace(/(\d{1,2})\s*일/g, '$1');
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
