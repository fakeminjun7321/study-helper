// 이미지 생성. 글은 설정한 공급자(Claude/OpenAI/Ollama)로 만들지만,
// 그림은 OpenAI 이미지 모델(gpt-image-2 우선, 실패 시 gpt-image-1 → dall-e-3)로 만든다. → OpenAI 키 필요.
import { getSettings } from '../store.js';

export function imageAvailable() {
  return !!getSettings().openai?.key;
}

async function callOpenAIImage(key, body) {
  const res = await fetch('https://api.openai.com/v1/images/generations', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    let detail = '';
    try { detail = JSON.stringify(await res.json()); } catch { detail = await res.text().catch(() => ''); }
    const e = new Error(`이미지 생성 실패 (${res.status}): ${String(detail).slice(0, 300)}`);
    e.status = res.status;
    throw e;
  }
  const data = await res.json();
  return data.data?.[0]?.b64_json;
}

// size: '1024x1024' | '1536x1024'(가로) | '1024x1536'(세로)
export async function generateImage({ prompt, size = '1024x1024', quality = 'medium' }) {
  const key = getSettings().openai?.key;
  if (!key) throw new Error('이미지 생성은 OpenAI API 키가 필요해요. 설정 → OpenAI 에 키를 넣어주세요.');

  // gpt-image-2 우선 → 안 되면 gpt-image-1 → 그래도 안 되면 dall-e-3 순으로 폴백
  let firstErr;
  for (const model of ['gpt-image-2', 'gpt-image-1']) {
    try {
      const b64 = await callOpenAIImage(key, { model, prompt, size, quality, n: 1 });
      if (b64) return b64;
    } catch (e) {
      if (!firstErr) firstErr = e;
    }
  }
  // 마지막 폴백: dall-e-3 (size 규격이 달라 변환)
  try {
    const dalleSize = size === '1536x1024' ? '1792x1024' : size === '1024x1536' ? '1024x1792' : '1024x1024';
    const b64 = await callOpenAIImage(key, {
      model: 'dall-e-3', prompt, size: dalleSize, response_format: 'b64_json', n: 1,
    });
    if (b64) return b64;
  } catch (e) {
    if (!firstErr) firstErr = e;
  }
  throw firstErr || new Error('이미지 생성에 실패했어요.');
}
