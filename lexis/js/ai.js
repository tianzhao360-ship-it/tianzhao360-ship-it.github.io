/**
 * Optional Client-Side AI Coach (Zero keys stored in repo; user enters key locally in Settings)
 * Compatible with Aliyun Bailian (Qwen), DeepSeek, OpenAI, and any OpenAI-compatible endpoint.
 * Powers 3 signature capabilities that beat "不背单词":
 *   1. Dynamic fresh context sentences (breaks fixed-sentence cue dependency)
 *   2. Active sentence output evaluation & natural native upgrade
 *   3. 3-turn roleplay mini-dialogue forcing active use of today's learned words
 */

export const AI_PROVIDERS = {
  qwen: {
    name: '阿里云百炼（Qwen，推荐）',
    base: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
    hint: '使用自己的百炼 API Key，国内/日本直连稳定'
  },
  deepseek: {
    name: 'DeepSeek',
    base: 'https://api.deepseek.com',
    model: 'deepseek-chat',
    hint: '低成本、中文解析清晰'
  },
  openai: {
    name: 'OpenAI',
    base: 'https://api.openai.com/v1',
    model: 'gpt-4.1-mini',
    hint: '需网络可访问 OpenAI'
  },
  custom: {
    name: '自定义 OpenAI 兼容接口',
    base: '',
    model: '',
    hint: '填写完整 Base URL 与模型名'
  }
};

export function hasAiConfigured(cfg) {
  const key = (cfg?.aiKeys?.[cfg.aiProvider] || '').trim();
  if (!key) return false;
  if (cfg.aiProvider === 'custom' && !(cfg.aiBase || '').trim()) return false;
  return true;
}

async function chatCompletion(cfg, messages, opts = {}) {
  const prov = AI_PROVIDERS[cfg.aiProvider] || AI_PROVIDERS.qwen;
  const key = (cfg.aiKeys?.[cfg.aiProvider] || '').trim();
  if (!key) throw new Error('请先在「词库 → 设置」中填入 AI 密钥');

  const base = (cfg.aiProvider === 'custom' ? cfg.aiBase : prov.base).replace(/\/+$/, '');
  const model = (cfg.aiModel || '').trim() || prov.model || 'qwen-plus';

  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${key}`
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: opts.temperature ?? 0.7,
      max_tokens: opts.maxTokens ?? 450
    })
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`AI 请求失败 (${res.status}): ${errText.slice(0, 120)}`);
  }
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) throw new Error('AI 返回内容为空');
  return content.trim();
}

function parseJsonBlock(text) {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('AI 返回格式无法解析');
  return JSON.parse(m[0]);
}

/**
 * 1. Generate a brand-new, natural spoken/CET-6 context sentence to break cue dependency.
 */
export async function generateFreshContext(cfg, wordObj) {
  const raw = await chatCompletion(cfg, [
    {
      role: 'system',
      content: '你是英语六级与口语教练。严格只输出合法 JSON，不要 markdown 代码块外多余解释。'
    },
    {
      role: 'user',
      content: `为英文词 "${wordObj.w}"（释义：${wordObj.full || wordObj.zh}）写 1 句全新的、地道自然的日常或学术英文例句（12-18 词），避免与原句 "${(wordObj.sen || '').replace(/\[|\]/g, '')}" 雷同。同时给 1 句自然口语替换说法。返回 JSON：{"en":"英文新例句","zh":"准确中文翻译","spokenTip":"一句简短口语用法提示（20字以内）"}`
    }
  ], { temperature: 0.85, maxTokens: 240 });
  return parseJsonBlock(raw);
}

/**
 * 2. Grade & upgrade learner's active sentence using target word(s).
 */
export async function evaluateOutputSentence(cfg, userSentence, targetWords, scenarioTitle) {
  const wordList = targetWords.map(w => `${w.w} (${w.zh})`).join(', ');
  const raw = await chatCompletion(cfg, [
    {
      role: 'system',
      content: '你是一位温和直接的英语口语外教，擅长把中式英文改成母语者脱口而出的自然表达。严格只返回 JSON。'
    },
    {
      role: 'user',
      content: `场景：${scenarioTitle}\n要求尽量用上目标词：${wordList}\n学习者写/说的句子："${userSentence}"\n请点评并升级，返回 JSON：{"score":0到100整数,"grammarOk":true或false,"verdict":"一句简洁精准的中文评价（25字以内）","natural":"最地道自然的母语升级版英文句子","cet6":"更适合六级写作/口语高分的一句升级版英文","why":"用大白话指出1-2个最值得改的点（50字以内）"}`
    }
  ], { temperature: 0.5, maxTokens: 360 });
  return parseJsonBlock(raw);
}

/**
 * 3. Multi-turn mini roleplay forcing learner to actively use target words.
 */
export async function replyRoleplayTurn(cfg, history, targetWords, scenario, turnNumber) {
  const wordsStr = targetWords.map(w => w.w).join(', ');
  const isLast = turnNumber >= 3;
  const sys = `You are a friendly, natural English conversation partner chatting in this real-life scenario: "${scenario.title}" (${scenario.prompt}).
The learner is practicing these target words: [${wordsStr}].
Rules:
- Reply in 2 short, natural spoken English sentences (B2/CET-6 level).
- Gently steer the topic so the learner can naturally use one of the remaining target words.
- ${isLast ? 'This is the final turn: wrap up warmly and give brief encouragement.' : 'End with one simple, engaging follow-up question.'}
- Return strict JSON only: {"replyEn":"your natural reply","replyZh":"简洁中文意译","recast":"如果用户上一句有明显语法或中式表达问题，给1句更地道改写，否则空字符串","tip":"给用户下一句的中文思路小提示（15字以内）"}`;

  const msgs = [
    { role: 'system', content: sys },
    ...history.map(m => ({ role: m.role, content: m.content }))
  ];
  const raw = await chatCompletion(cfg, msgs, { temperature: 0.75, maxTokens: 300 });
  return parseJsonBlock(raw);
}
