// AI 공급자 추상화. 설정에서 고른 공급자로 동일한 인터페이스를 노출한다.
//
// 메시지 형식(내부 공통):
//   message = { role: 'user'|'assistant', content: string | Part[] }
//   Part = { type:'text', text } | { type:'image', mediaType, data(b64) } | { type:'pdf', data(b64) }
//
// chat({ system, messages, json, maxTokens, temperature }) -> { text }
import { getSettings } from '../store.js';
import { parseJsonLoose } from '../util.js';

export function capabilities(settings = getSettings()) {
  const p = settings.provider;
  return {
    provider: p,
    model: settings[p]?.model || '',
    supportsVision: ['anthropic', 'openai', 'ollama'].includes(p),
    // PDF를 파일 그대로 받을 수 있는가? (아니면 호출 전에 이미지로 변환해야 함)
    supportsPdf: p === 'anthropic',
  };
}

function asParts(content) {
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  return content;
}

// ---------------- Anthropic ----------------
async function anthropicChat(cfg, { system, messages, maxTokens, temperature }) {
  if (!cfg.key) throw new Error('Claude API 키가 없습니다. 설정에서 입력하세요.');
  const body = {
    model: cfg.model,
    max_tokens: maxTokens,
    temperature,
    messages: messages.map((m) => ({
      role: m.role,
      content: asParts(m.content).map(partToAnthropic),
    })),
  };
  if (system) body.system = system;
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': cfg.key,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await httpError('Claude', res);
  const data = await res.json();
  const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
  return { text };
}
function partToAnthropic(p) {
  if (p.type === 'text') return { type: 'text', text: p.text };
  if (p.type === 'image') return { type: 'image', source: { type: 'base64', media_type: p.mediaType, data: p.data } };
  if (p.type === 'pdf') return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: p.data } };
  return { type: 'text', text: '' };
}

// ---------------- OpenAI / Groq (OpenAI 호환) ----------------
async function openaiChat(cfg, opts, baseUrl) {
  if (!cfg.key) throw new Error('API 키가 없습니다. 설정에서 입력하세요.');
  const { system, messages, json, maxTokens, temperature } = opts;
  const msgs = [];
  if (system) msgs.push({ role: 'system', content: system });
  for (const m of messages) {
    msgs.push({ role: m.role, content: asParts(m.content).map(partToOpenAI) });
  }
  const model = cfg.model || 'gpt-5.5';
  const body = { model, messages: msgs };
  // 신형 모델(gpt-5+, o-시리즈)은 max_tokens 대신 max_completion_tokens를 쓰고
  // temperature 커스텀을 거부하는 경우가 많다 → 분기 처리.
  const isNewGen = /^(o\d|gpt-5|gpt-6)/i.test(model);
  if (isNewGen) {
    body.max_completion_tokens = maxTokens;
  } else {
    body.max_tokens = maxTokens;
    body.temperature = temperature;
  }
  if (json) body.response_format = { type: 'json_object' };
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.key}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await httpError('OpenAI', res);
  const data = await res.json();
  return { text: data.choices?.[0]?.message?.content || '' };
}
function partToOpenAI(p) {
  if (p.type === 'text') return { type: 'text', text: p.text };
  if (p.type === 'image') return { type: 'image_url', image_url: { url: `data:${p.mediaType};base64,${p.data}` } };
  // PDF는 OpenAI 호환 chat에서 직접 지원 안 함 → 호출 전에 이미지로 변환되어 있어야 함
  return { type: 'text', text: '[PDF 첨부는 이 공급자에서 직접 지원되지 않습니다]' };
}

// ---------------- Ollama (로컬) ----------------
async function ollamaChat(cfg, { system, messages, json, maxTokens, temperature }) {
  if (!cfg.model) throw new Error('Ollama 모델이 선택되지 않았어요. ⚙설정 → Ollama 에서 설치된 모델을 골라주세요.');
  const msgs = [];
  if (system) msgs.push({ role: 'system', content: system });
  for (const m of messages) {
    const parts = asParts(m.content);
    const text = parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n');
    const images = parts.filter((p) => p.type === 'image').map((p) => p.data);
    const msg = { role: m.role, content: text };
    if (images.length) msg.images = images;
    msgs.push(msg);
  }
  const body = {
    model: cfg.model,
    messages: msgs,
    stream: false,
    options: { temperature, num_predict: maxTokens },
  };
  if (json) body.format = 'json';
  let res;
  try {
    res = await fetch(`${cfg.url.replace(/\/$/, '')}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (e) {
    throw new Error(`Ollama에 연결할 수 없습니다 (${cfg.url}). Ollama가 켜져 있는지 확인하세요. ${e.message}`);
  }
  if (!res.ok) {
    const err = await httpError('Ollama', res);
    if (res.status === 404 || /not found/i.test(err.message)) {
      throw new Error(`Ollama에 '${cfg.model}' 모델이 없어요. 터미널에서 'ollama pull ${cfg.model}' 하거나, ⚙설정에서 설치된 모델을 골라주세요.`);
    }
    throw err;
  }
  const data = await res.json();
  return { text: data.message?.content || '' };
}

async function httpError(name, res) {
  let detail = '';
  try {
    detail = JSON.stringify(await res.json());
  } catch {
    detail = await res.text().catch(() => '');
  }
  const e = new Error(`${name} 요청 실패 (${res.status}): ${String(detail).slice(0, 400)}`);
  e.status = res.status;
  return e;
}

// ---------------- 공통 진입점 ----------------
export async function chat(opts) {
  const settings = getSettings();
  const p = settings.provider;
  const cfg = settings[p];
  const merged = {
    system: opts.system || '',
    messages: opts.messages || [],
    json: !!opts.json,
    maxTokens: opts.maxTokens || 4096,
    temperature: opts.temperature ?? 0.4,
  };
  if (p === 'anthropic') return anthropicChat(cfg, merged);
  if (p === 'openai') return openaiChat(cfg, merged, 'https://api.openai.com/v1');
  if (p === 'ollama') return ollamaChat(cfg, merged);
  throw new Error(`알 수 없는 공급자: ${p}`);
}

// JSON 응답을 강제하고 파싱까지 해서 반환.
export async function chatJson(opts) {
  const { text } = await chat({ ...opts, json: true });
  return parseJsonLoose(text);
}
