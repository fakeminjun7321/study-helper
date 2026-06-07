import crypto from 'node:crypto';

export function newId() {
  return crypto.randomUUID();
}

// AI가 코드블록/잡설을 섞어 보내도 JSON만 뽑아낸다.
export function parseJsonLoose(text) {
  if (typeof text !== 'string') return text;
  let t = text.trim();
  // ```json ... ``` 펜스 제거
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();
  // 그대로 파싱 시도
  try {
    return JSON.parse(t);
  } catch {}
  // 첫 { 또는 [ 부터 짝 맞는 마지막까지 잘라서 시도
  const start = t.search(/[{[]/);
  if (start === -1) throw new Error('JSON을 찾지 못했습니다.');
  const open = t[start];
  const close = open === '{' ? '}' : ']';
  const end = t.lastIndexOf(close);
  if (end > start) {
    const slice = t.slice(start, end + 1);
    return JSON.parse(slice);
  }
  throw new Error('JSON 파싱 실패');
}

export function mediaTypeForExt(ext) {
  ext = (ext || '').toLowerCase().replace(/^\./, '');
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'png') return 'image/png';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'txt' || ext === 'md') return 'text/plain';
  return 'application/octet-stream';
}
