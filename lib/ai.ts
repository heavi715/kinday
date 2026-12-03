import type { Draw } from './content.ts';

export function aiConfig() {
  const { KINDAY_AI_URL: endpoint, KINDAY_AI_KEY: key, KINDAY_AI_MODEL: model } = process.env;
  if (!endpoint || !key || !model) return null;
  try {
    const url = new URL(endpoint);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1')) return null;
    if (url.username || url.password) return null;
    return { url, key, model };
  } catch { return null; }
}

export async function polishPraise(draw: Draw, timeout: number): Promise<Draw> {
  const config = aiConfig();
  if (!config) throw new Error('AI is not configured');
  const response = await fetch(config.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + config.key },
    signal: AbortSignal.timeout(timeout),
    redirect: 'error',
    body: JSON.stringify({
      model: config.model,
      messages: [
        { role: 'system', content: '改写编辑给出的职场夸夸。只输出30–110字简体中文纯文本。保留条件语气和原意，不编造个人经历，不预测运势，不提供医疗、投资或其他高风险指引。' },
        { role: 'user', content: JSON.stringify({ praise: draw.praise, action: draw.action }) },
      ],
    }),
  });
  if (!response.ok) throw new Error('AI request failed');
  const result = await response.json();
  const text = result.choices?.[0]?.message?.content;
  if (typeof text !== 'string') throw new Error('AI returned no text');
  const praise = text.trim();
  if (praise.length < 30 || praise.length > 110 || /[<>\n\r]|`|必有|注定|改命|破财|投资|诊断/.test(praise)) {
    throw new Error('AI output rejected');
  }
  return { ...draw, praise, source: 'ai' };
}
