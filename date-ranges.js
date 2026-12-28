const parseInputDate = value => {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
};

const toInputDate = date => {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
};

const addDays = (date, amount) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + amount);

export function getOperationDate(value, referenceDate) {
  const text = String(value ?? '').trim();
  const explicit = /^\s*(\d{2}|\d{4})(?:\s*년\s*|[-./]\s*)(\d{1,2})(?:\s*월\s*|[-./]\s*)(\d{1,2})(?!\d)\s*(?:일|\.|(?=$|\s|T))/.exec(text);
  const implicit = /^(\d{1,2})(?:\s*월\s*|[-./]\s*)(\d{1,2})(?!\d)\s*(?:일|\.|$)/.exec(text);
  if (!explicit && !implicit) return null;
  const dateAt = (year, month, day) => {
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : null;
  };
  if (explicit) {
    const [, year, month, day] = explicit;
    return dateAt(Number(year) + (year.length === 2 ? 2000 : 0), Number(month), Number(day));
  }
  const reference = new Date(referenceDate);
  if (!Number.isFinite(reference.getTime())) return null;
  const year = reference.getUTCFullYear();
  const [, month, day] = implicit.map(Number);
  return [year, year - 1, year + 1].map(candidate => dateAt(candidate, month, day)).filter(Boolean)
    .sort((a, b) => Math.abs(Date.parse(a) - reference) - Math.abs(Date.parse(b) - reference))[0] ?? null;
}

export function getSelectedCampaignPeriod(rows, { campaign, business, yesterday }) {
  if (!campaign || campaign === 'all') return null;
  const selected = rows.filter(row => row.campaign === campaign && (business === 'all' || row.business === business));
  const earliest = dates => dates.filter(date => date && date <= yesterday).sort()[0];
  const groupsByBusiness = new Map();
  for (const row of selected) {
    const key = row.business;
    if (!groupsByBusiness.has(key)) groupsByBusiness.set(key, []);
    groupsByBusiness.get(key).push(row);
  }
  const starts = [...groupsByBusiness.values()].map(unit =>
    earliest(unit.map(row => getOperationDate(row.operationStart, row.firstRecordedDate ?? yesterday)))
    ?? earliest(unit.map(row => row.firstRecordedDate)));
  const start = earliest(starts);
  return start ? { start, end: yesterday } : null;
}

export function getCalendarProgress(asOf, campaignStart, campaignEnd) {
  const current = new Date(asOf);
  if (!Number.isFinite(current.getTime())) return { campaign: null, month: null };
  const monthEnd = new Date(current);
  monthEnd.setUTCMonth(current.getUTCMonth() + 1, 0);
  const start = campaignStart ? Date.parse(campaignStart) : NaN;
  const end = campaignEnd ? Date.parse(campaignEnd) : NaN;
  const inclusiveDays = (from, to) => (to - from) / 86400000 + 1;
  const campaign = start <= end
    ? Math.max(0, inclusiveDays(start, Math.min(current.getTime(), end))) / inclusiveDays(start, end) * 100
    : null;
  return { campaign, month: current.getUTCDate() / monthEnd.getUTCDate() * 100 };
}

export function getCalendarMonth(value) {
  const date = new Date(value ?? '');
  if (!Number.isFinite(date.getTime())) return null;
  date.setUTCDate(1);
  const start = date.toISOString().slice(0, 10);
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  return { start, end: date.toISOString().slice(0, 10) };
}

export function getComparisonDateRange(startValue, endValue, preset) {
  const currentStart = parseInputDate(startValue);
  const currentEnd = parseInputDate(endValue);

  if (preset === 'last-year') {
    return {
      start: toInputDate(new Date(currentStart.getFullYear() - 1, currentStart.getMonth(), currentStart.getDate())),
      end: toInputDate(new Date(currentEnd.getFullYear() - 1, currentEnd.getMonth(), currentEnd.getDate())),
    };
  }

  const offsets = { 'previous-weekday': -7, 'previous-month-weekday': -28 };
  if (preset in offsets) {
    return {
      start: toInputDate(addDays(currentStart, offsets[preset])),
      end: toInputDate(addDays(currentEnd, offsets[preset])),
    };
  }

  const days = Math.max(1, Math.round((currentEnd - currentStart) / 86400000) + 1);
  const comparisonEnd = addDays(currentStart, -1);
  return {
    start: toInputDate(addDays(comparisonEnd, -(days - 1))),
    end: toInputDate(comparisonEnd),
  };
}
