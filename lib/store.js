// 아주 단순한 로컬 JSON 저장소. 개인용 단일 사용자라 동기 fs로 충분하다.
// data/ 폴더 안에 컬렉션별 .json 파일로 보관한다.
import fs from 'node:fs';
import path from 'node:path';
import { DIRS, ensureDir } from './paths.js';

const DATA_DIR = ensureDir(DIRS.data);

function filePath(name) {
  return path.join(DATA_DIR, `${name}.json`);
}

export function read(name, fallback) {
  const p = filePath(name);
  if (!fs.existsSync(p)) return structuredClone(fallback);
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return structuredClone(fallback);
  }
}

export function write(name, data) {
  fs.writeFileSync(filePath(name), JSON.stringify(data, null, 2), 'utf8');
  return data;
}

// ---- 설정 ----
const DEFAULT_SETTINGS = {
  provider: 'anthropic', // anthropic | openai | ollama
  anthropic: { key: '', model: 'claude-opus-4-8' },
  openai: { key: '', model: 'gpt-5.5' },
  ollama: { url: 'http://127.0.0.1:11434', model: '' },
  transcription: { model: 'Xenova/whisper-base', language: 'korean' },
};

export function getSettings() {
  const s = read('settings', DEFAULT_SETTINGS);
  // 환경변수가 있으면 키 비어있을 때 채워준다(편의).
  s.anthropic = s.anthropic || {};
  s.openai = s.openai || {};
  s.ollama = s.ollama || {};
  s.transcription = s.transcription || { ...DEFAULT_SETTINGS.transcription };
  if (!s.anthropic.key && process.env.ANTHROPIC_API_KEY) s.anthropic.key = process.env.ANTHROPIC_API_KEY;
  if (!s.openai.key && process.env.OPENAI_API_KEY) s.openai.key = process.env.OPENAI_API_KEY;
  return { ...DEFAULT_SETTINGS, ...s };
}

export function saveSettings(patch) {
  const cur = read('settings', DEFAULT_SETTINGS);
  const next = { ...DEFAULT_SETTINGS, ...cur, ...patch };
  return write('settings', next);
}

// ---- 컬렉션 헬퍼 ----
export function list(name) {
  return read(name, []);
}

export function insert(name, item) {
  const arr = read(name, []);
  arr.push(item);
  write(name, arr);
  return item;
}

export function update(name, id, patch) {
  const arr = read(name, []);
  const i = arr.findIndex((x) => x.id === id);
  if (i === -1) return null;
  arr[i] = { ...arr[i], ...patch };
  write(name, arr);
  return arr[i];
}

export function remove(name, id) {
  const arr = read(name, []);
  const next = arr.filter((x) => x.id !== id);
  write(name, next);
  return arr.length !== next.length;
}

export function findById(name, id) {
  return read(name, []).find((x) => x.id === id) || null;
}
