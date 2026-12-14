import { snapshotMedia, snapshotMetrics, validateMediaQuestion } from './campaign-questions.js';

const responseSchema = mediaNames => ({
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['lookup', 'unsupported'] },
    media: { type: 'string', enum: ['all', ...mediaNames] },
    basis: { type: 'string', enum: ['media', 'ga'] },
    start: { type: 'string' },
    end: { type: 'string' },
    metrics: { type: 'array', items: { type: 'string', enum: snapshotMetrics } },
    breakdown: { type: 'boolean' },
  },
  required: ['kind', 'media', 'basis', 'start', 'end', 'metrics', 'breakdown'],
  additionalProperties: false,
});

export async function resolveMediaQuestion(question, latestDate, { apiKey, model = 'gpt-6-luna', fetcher = fetch, mediaNames = snapshotMedia } = {}) {
  if (!apiKey) return null;
  const response = await fetcher('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(12000),
    body: JSON.stringify({
      model,
      store: false,
      max_output_tokens: 256,
      ...(model === 'gpt-6-luna' && { reasoning: { effort: 'none' } }),
      instructions: [
        'Extract intent for one aggregated Blackyak advertising lookup. Return only the structured filters. Never supply numbers or SQL.',
        `Use Asia/Seoul calendar dates (YYYY-MM-DD). Yesterday and latest available day are ${latestDate}.`,
        'Supported metrics: advertising spend (cost), clicks (clicks), purchases (purchases), conversion revenue (revenue), and ROAS (roas). Choose ga only if the user asks for GA conversion metrics. Cost and clicks always come from media.',
        'Use all only if the user asks for all media or leaves media unspecified. 네이버 SA means Naver Search Ads and is separate from 네이버 GFA. 네이버 alone is ambiguous.',
        'If the user asks for a per-media breakdown, use media all and breakdown true. If the user asks for all performance metrics, use all five allowed metrics.',
        'Return unsupported for unknown media, more than one explicitly named media, mixed GA and media conversion metrics, unclear dates, comparison, campaign-specific, BY/BK, MKT/PERF, unsupported metrics, or unrelated requests. For unsupported use empty dates and metrics.',
      ].join('\n'),
      input: question,
      text: { format: { type: 'json_schema', name: 'blackyak_media_lookup', strict: true, schema: responseSchema(mediaNames) } },
    }),
  });
  if (!response.ok) throw new Error(`Responses API 요청 실패 (${response.status})`);
  const result = await response.json();
  if (result.status !== 'completed') return null;
  const text = (result.output ?? []).flatMap(item => item.content ?? [])
    .find(item => item.type === 'output_text')?.text;
  if (!text) return null;
  const intent = JSON.parse(text);
  return intent.kind === 'lookup' ? validateMediaQuestion(intent, latestDate, mediaNames) : null;
}
