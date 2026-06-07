import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import * as store from './lib/store.js';
import { DIRS, ensureDir } from './lib/paths.js';
import { newId } from './lib/util.js';
import { chat as aiChat, chatJson, capabilities } from './lib/ai/provider.js';
import { extractSource } from './lib/extract.js';
import {
  CHAT_SYSTEM,
  buildChatContext,
  extractionToText,
  buildQuiz,
  buildReport,
  buildMindmap,
  buildFlashcards,
  buildTable,
  buildAudioOverview,
  buildSlides,
  buildInfographic,
  buildPractice,
  buildGrade,
  buildWorkQuiz,
  buildEngQuiz,
  buildCloze,
} from './lib/prompts.js';
import { generateImage, imageAvailable } from './lib/ai/image.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPLOAD_DIR = ensureDir(DIRS.uploads);
const GEN_DIR = ensureDir(DIRS.generated); // 생성 이미지(쓰기 가능 위치) — /generated 로 따로 서빙

// Fisher-Yates 셔플(매번 카드 앞부분이 같지 않게)
function shuffleInPlace(a) {
  if (!Array.isArray(a)) return a;
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function saveGeneratedImage(b64) {
  const id = newId();
  fs.writeFileSync(path.join(GEN_DIR, `${id}.png`), Buffer.from(b64, 'base64'));
  return `/generated/${id}.png`;
}

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/generated', express.static(GEN_DIR));

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) => cb(null, `${newId()}__${Buffer.from(file.originalname, 'latin1').toString('utf8').replace(/[^\w.\-가-힣]/g, '_')}`),
  }),
  limits: { fileSize: 50 * 1024 * 1024 },
});

const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => {
  console.error(e);
  res.status(500).json({ error: e.message || String(e) });
});

// ---------------- 설정 ----------------
app.get('/api/settings', (req, res) => {
  const s = store.getSettings();
  // 로컬 전용(127.0.0.1) 앱이라 저장된 키를 그대로 돌려줘서 설정창에 채워 보여준다
  // → "한 번 저장하면 다시 안 넣어도 됨"을 사용자가 눈으로 확인할 수 있게.
  res.json({
    provider: s.provider,
    anthropic: { model: s.anthropic.model, hasKey: !!s.anthropic.key, key: s.anthropic.key || '' },
    openai: { model: s.openai.model, hasKey: !!s.openai.key, key: s.openai.key || '' },
    ollama: { url: s.ollama.url, model: s.ollama.model },
    transcription: { model: s.transcription.model, language: s.transcription.language },
  });
});

app.post('/api/settings', wrap((req, res) => {
  const cur = store.getSettings();
  const b = req.body || {};
  const patch = { provider: b.provider || cur.provider };
  for (const p of ['anthropic', 'openai']) {
    patch[p] = { ...cur[p] };
    if (b[p]?.model !== undefined) patch[p].model = b[p].model;
    if (b[p]?.key) patch[p].key = b[p].key; // 빈 값이면 기존 유지
  }
  patch.ollama = { ...cur.ollama };
  if (b.ollama?.url !== undefined) patch.ollama.url = b.ollama.url;
  if (b.ollama?.model !== undefined) patch.ollama.model = b.ollama.model;
  patch.transcription = { ...cur.transcription };
  if (b.transcription?.model !== undefined) patch.transcription.model = b.transcription.model;
  if (b.transcription?.language !== undefined) patch.transcription.language = b.transcription.language;
  store.saveSettings(patch);
  res.json({ ok: true });
}));

app.get('/api/capabilities', (req, res) => res.json(capabilities()));

// 설치된 Ollama 모델 목록 (설정창 드롭다운용 프록시)
app.get('/api/ollama/models', wrap(async (req, res) => {
  const base = (req.query.url || store.getSettings().ollama?.url || 'http://127.0.0.1:11434').replace(/\/$/, '');
  try {
    const r = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return res.status(502).json({ error: `Ollama 응답 오류 (${r.status})` });
    const data = await r.json();
    res.json({ models: (data.models || []).map((m) => m.name).filter(Boolean) });
  } catch (e) {
    res.status(502).json({ error: `Ollama에 연결 실패 (${base}). 터미널에서 'ollama serve'가 켜져 있는지 확인해줘.` });
  }
}));

// 현재 설정으로 AI 연결 테스트
app.post('/api/test-ai', wrap(async (req, res) => {
  const r = await aiChat({
    messages: [{ role: 'user', content: '한국어로 "연결 성공"이라고만 답해.' }],
    maxTokens: 20,
    temperature: 0,
  });
  res.json({ ok: true, reply: r.text.trim() });
}));

// ---------------- 노트북 ----------------
app.get('/api/notebooks', (req, res) => {
  const notebooks = store.list('notebooks');
  const sources = store.list('sources');
  res.json(notebooks.map((n) => ({
    ...n,
    sourceCount: sources.filter((s) => s.notebookId === n.id).length,
  })));
});

app.post('/api/notebooks', wrap((req, res) => {
  const { title, subject } = req.body || {};
  if (!title) return res.status(400).json({ error: '제목이 필요합니다.' });
  const nb = { id: newId(), title, subject: subject || 'korean', createdAt: Date.now() };
  store.insert('notebooks', nb);
  res.json(nb);
}));

app.get('/api/notebooks/:id', (req, res) => {
  const nb = store.findById('notebooks', req.params.id);
  if (!nb) return res.status(404).json({ error: '노트북을 찾을 수 없습니다.' });
  const sources = store.list('sources')
    .filter((s) => s.notebookId === nb.id)
    .map(({ extraction, ...rest }) => ({ ...rest, hasExtraction: !!extraction }));
  res.json({ ...nb, sources });
});

app.delete('/api/notebooks/:id', wrap((req, res) => {
  const id = req.params.id;
  const sources = store.list('sources').filter((s) => s.notebookId === id);
  for (const s of sources) {
    if (s.storedPath && fs.existsSync(s.storedPath)) fs.rmSync(s.storedPath, { force: true });
    store.remove('sources', s.id);
  }
  const chats = store.read('chats', {});
  delete chats[id];
  store.write('chats', chats);
  for (const a of store.list('artifacts').filter((a) => a.notebookId === id)) store.remove('artifacts', a.id);
  for (const p of store.list('practice').filter((p) => p.notebookId === id)) store.remove('practice', p.id);
  for (const s of store.list('srs').filter((s) => s.notebookId === id)) store.remove('srs', s.id);
  for (const w of store.list('wrong').filter((w) => w.notebookId === id)) store.remove('wrong', w.id);
  store.remove('notebooks', id);
  res.json({ ok: true });
}));

// ---------------- 소스 업로드/추출 ----------------
app.post('/api/notebooks/:id/sources', upload.single('file'), wrap(async (req, res) => {
  const nb = store.findById('notebooks', req.params.id);
  if (!nb) return res.status(404).json({ error: '노트북을 찾을 수 없습니다.' });
  if (!req.file) return res.status(400).json({ error: '파일이 없습니다.' });

  const src = {
    id: newId(),
    notebookId: nb.id,
    originalName: Buffer.from(req.file.originalname, 'latin1').toString('utf8'),
    storedPath: req.file.path,
    mimetype: req.file.mimetype,
    size: req.file.size,
    status: 'processing',
    createdAt: Date.now(),
  };
  store.insert('sources', src);
  res.json({ ...src, storedPath: undefined });

  // 백그라운드 추출
  (async () => {
    try {
      const buffer = fs.readFileSync(src.storedPath);
      const { extraction, meta } = await extractSource({
        buffer,
        filename: src.originalName,
        mimetype: src.mimetype,
        subjectHint: nb.subject === 'english' ? '영어' : nb.subject === 'korean' ? '국어' : '',
      });
      store.update('sources', src.id, { status: 'ready', extraction, meta });
      console.log(`✅ 추출 완료: ${src.originalName}`);
    } catch (e) {
      console.error(`❌ 추출 실패: ${src.originalName}:`, e.message);
      store.update('sources', src.id, { status: 'error', error: e.message });
    }
  })();
}));

app.get('/api/sources/:id', (req, res) => {
  const s = store.findById('sources', req.params.id);
  if (!s) return res.status(404).json({ error: '소스를 찾을 수 없습니다.' });
  res.json({ ...s, storedPath: undefined });
});

app.delete('/api/sources/:id', wrap((req, res) => {
  const s = store.findById('sources', req.params.id);
  if (s?.storedPath && fs.existsSync(s.storedPath)) fs.rmSync(s.storedPath, { force: true });
  store.remove('sources', req.params.id);
  res.json({ ok: true });
}));

// 노트북의 모든 ready 소스를 합쳐 컨텍스트 텍스트로
function notebookSourceText(notebookId, maxChars = 45000) {
  const sources = store.list('sources').filter((s) => s.notebookId === notebookId && s.status === 'ready');
  const text = sources.map((s) => extractionToText(s.extraction)).join('\n\n==========\n\n');
  return text.slice(0, maxChars);
}

// 노트북 소스에서 인식된 문학작품 목록(제목 중복 제거)
function notebookWorks(notebookId) {
  const sources = store.list('sources').filter((s) => s.notebookId === notebookId && s.status === 'ready');
  const seen = new Set();
  const works = [];
  for (const s of sources) {
    for (const w of (s.extraction?.works || [])) {
      const title = (w.work_title || '').trim();
      if (!title || seen.has(title)) continue;
      seen.add(title);
      works.push({ title, author: w.author || '', kind: w.kind || '' });
    }
  }
  return works;
}

app.get('/api/notebooks/:id/works', (req, res) => {
  res.json(notebookWorks(req.params.id));
});

// ---------------- 채팅 ----------------
app.get('/api/notebooks/:id/chat', (req, res) => {
  const chats = store.read('chats', {});
  res.json(chats[req.params.id] || []);
});

app.post('/api/notebooks/:id/chat', wrap(async (req, res) => {
  const nb = store.findById('notebooks', req.params.id);
  if (!nb) return res.status(404).json({ error: '노트북을 찾을 수 없습니다.' });
  const message = (req.body?.message || '').trim();
  if (!message) return res.status(400).json({ error: '메시지가 비었습니다.' });

  const chats = store.read('chats', {});
  const history = chats[nb.id] || [];
  const sourceText = notebookSourceText(nb.id);

  const messages = [
    { role: 'user', content: buildChatContext(sourceText) },
    { role: 'assistant', content: '네, 학습지 소스를 참고해서 도와줄게요.' },
    ...history.slice(-10).map((m) => ({ role: m.role, content: m.content })),
    { role: 'user', content: message },
  ];

  const r = await aiChat({ system: CHAT_SYSTEM, messages, maxTokens: 2000, temperature: 0.5 });
  const reply = r.text.trim();

  history.push({ role: 'user', content: message, ts: Date.now() });
  history.push({ role: 'assistant', content: reply, ts: Date.now() });
  chats[nb.id] = history;
  store.write('chats', chats);

  res.json({ reply });
}));

// ---------------- 스튜디오 (보고서·마인드맵·플래시카드·표·퀴즈) ----------------
async function generateArtifact(nb, kind, options) {
  const sourceText = notebookSourceText(nb.id);
  if (!sourceText) throw new Error('먼저 학습지를 업로드하고 분석이 끝나야 해요.');

  // 보고서는 마크다운 텍스트
  if (kind === 'report') {
    const { system, user } = buildReport({ subject: nb.subject, sourceText, options });
    const { text } = await aiChat({ system, messages: [{ role: 'user', content: user }], maxTokens: options.length === 'long' ? 9000 : 6000, temperature: 0.4 });
    return { markdown: text };
  }

  // 슬라이드 자료: 텍스트(설정 공급자) + 이미지(OpenAI gpt-image-2)
  if (kind === 'slides') {
    const { system, user } = buildSlides({ subject: nb.subject, sourceText, options });
    const deck = await chatJson({ system, messages: [{ role: 'user', content: user }], maxTokens: 6000, temperature: 0.4 });
    const maxSlides = options.length === 'short' ? 5 : options.length === 'long' ? 10 : 7;
    const slides = (deck.slides || []).slice(0, maxSlides);
    const canImage = imageAvailable();
    await Promise.all(slides.map(async (sl) => {
      if (!sl.image_prompt) return;
      if (!canImage) { sl.image_error = '이미지 생성은 OpenAI 키 필요'; return; }
      try { sl.image_url = saveGeneratedImage(await generateImage({ prompt: sl.image_prompt, size: '1536x1024', quality: 'medium' })); }
      catch (e) { sl.image_error = e.message; }
    }));
    return { title: deck.title, slides };
  }

  // 인포그래픽: 텍스트 + 이미지 1장 (방향·스타일 맞춤)
  if (kind === 'infographic') {
    const { system, user } = buildInfographic({ subject: nb.subject, sourceText, options });
    const info = await chatJson({ system, messages: [{ role: 'user', content: user }], maxTokens: 4000, temperature: 0.4 });
    // 방향 → 이미지 비율
    const size = options.orientation === 'landscape' ? '1536x1024'
      : options.orientation === 'square' ? '1024x1024' : '1024x1536';
    // 시각적 스타일 → 이미지 프롬프트 접미사
    const STYLE = {
      cute: 'in a cute, kawaii illustrated style with soft rounded shapes',
      clay: 'in a 3D clay / claymation render style',
      sketch: 'in a hand-drawn sketch-note / doodle style',
      anime: 'in a Japanese anime illustration style',
      editorial: 'in a sleek modern editorial illustration style',
    };
    const styleSuffix = STYLE[options.style] ? `, ${STYLE[options.style]}` : '';
    let image_url = null, image_error = null;
    if (!imageAvailable()) image_error = '이미지 생성은 OpenAI 키 필요 (설정 → OpenAI)';
    else {
      try { image_url = saveGeneratedImage(await generateImage({ prompt: (info.image_prompt || '') + styleSuffix, size, quality: 'high' })); }
      catch (e) { image_error = e.message; }
    }
    return { title: info.title, sections: info.sections, image_url, image_error };
  }
  // 플래시카드(스튜디오): 매번 다른 단어가 나오게 — 직전 카드 회피 + 시드 + 섞기
  if (kind === 'flashcards') {
    const prev = store.list('artifacts').find((a) => a.notebookId === nb.id && a.kind === 'flashcards');
    const avoid = prev ? (prev.data?.items || []).map((c) => c && c.front).filter(Boolean) : [];
    const seed = Math.floor(Math.random() * 100000);
    const { system, user } = buildFlashcards({ subject: nb.subject, sourceText, options: { ...options, avoid, seed } });
    const d = await chatJson({ system, messages: [{ role: 'user', content: user }], maxTokens: 12000, temperature: 0.85 });
    if (d && Array.isArray(d.items)) shuffleInPlace(d.items);
    else if (Array.isArray(d)) shuffleInPlace(d);
    return d;
  }
  // 나머지는 JSON
  const builders = { quiz: buildQuiz, mindmap: buildMindmap, table: buildTable, audio: buildAudioOverview, cloze: buildCloze };
  const b = builders[kind];
  if (!b) throw new Error(`알 수 없는 종류: ${kind}`);
  const { system, user } = b({ subject: nb.subject, sourceText, options });
  return chatJson({ system, messages: [{ role: 'user', content: user }], maxTokens: 12000, temperature: kind === 'quiz' ? 0.5 : 0.4 });
}

app.post('/api/notebooks/:id/studio', wrap(async (req, res) => {
  const nb = store.findById('notebooks', req.params.id);
  if (!nb) return res.status(404).json({ error: '노트북을 찾을 수 없습니다.' });
  const kind = req.body?.kind;
  const data = await generateArtifact(nb, kind, req.body?.options || {});
  const arts = store.list('artifacts');
  const existing = arts.find((a) => a.notebookId === nb.id && a.kind === kind);
  if (existing) store.update('artifacts', existing.id, { data, createdAt: Date.now() });
  else store.insert('artifacts', { id: newId(), notebookId: nb.id, kind, data, createdAt: Date.now() });
  res.json({ kind, data });
}));

app.get('/api/notebooks/:id/studio', (req, res) => {
  const arts = store.list('artifacts').filter((a) => a.notebookId === req.params.id);
  const map = {};
  for (const a of arts) map[a.kind] = { data: a.data, createdAt: a.createdAt };
  res.json(map);
});

// ---------------- 연습 (영어: 영작·배열·키워드·단어암기·내신유형 / 국어: 서술형 등) ----------------
const ENG_QUIZ_KINDS = new Set(['grammar', 'blank', 'wordctx', 'theme', 'comprehension']);
app.post('/api/notebooks/:id/practice', wrap(async (req, res) => {
  const nb = store.findById('notebooks', req.params.id);
  if (!nb) return res.status(404).json({ error: '노트북을 찾을 수 없습니다.' });
  const sourceText = notebookSourceText(nb.id);
  if (!sourceText) return res.status(400).json({ error: '먼저 학습지를 업로드하고 분석이 끝나야 해요.' });
  const kind = req.body?.kind;
  const options = req.body?.options || {};
  let data;
  if (kind === 'vocab') {
    // 직전 단어를 회피 목록으로 주고 + 무작위 시드 + 높은 temperature로 매번 다른 단어가 나오게
    const prev = store.list('practice').find((a) => a.notebookId === nb.id && a.kind === 'vocab');
    const avoid = prev ? (prev.data?.items || []).map((c) => c && c.front).filter(Boolean) : [];
    const seed = Math.floor(Math.random() * 100000);
    const { system, user } = buildFlashcards({ subject: nb.subject, sourceText, options: { ...options, avoid, seed } });
    data = await chatJson({ system, messages: [{ role: 'user', content: user }], maxTokens: 8000, temperature: 0.85 });
    if (data && Array.isArray(data.items)) shuffleInPlace(data.items);
    else if (Array.isArray(data)) shuffleInPlace(data);
  } else if (kind === 'workquiz') {
    const { system, user } = buildWorkQuiz({ sourceText, work: options.work, options });
    data = await chatJson({ system, messages: [{ role: 'user', content: user }], maxTokens: 12000, temperature: 0.5 });
  } else if (ENG_QUIZ_KINDS.has(kind)) {
    const { system, user } = buildEngQuiz({ sourceText, focus: kind, options });
    data = await chatJson({ system, messages: [{ role: 'user', content: user }], maxTokens: 12000, temperature: 0.5 });
  } else {
    const { system, user } = buildPractice({ kind, sourceText, options });
    data = await chatJson({ system, messages: [{ role: 'user', content: user }], maxTokens: 8000, temperature: 0.5 });
  }
  // 결과 보존(종류별 1개 최신본) — 스튜디오처럼 다시 열어도 남아있게
  const ps = store.list('practice');
  const existing = ps.find((a) => a.notebookId === nb.id && a.kind === kind);
  if (existing) store.update('practice', existing.id, { data, options, createdAt: Date.now() });
  else store.insert('practice', { id: newId(), notebookId: nb.id, kind, data, options, createdAt: Date.now() });
  res.json({ kind, data });
}));

app.get('/api/notebooks/:id/practice', (req, res) => {
  const ps = store.list('practice').filter((a) => a.notebookId === req.params.id);
  const map = {};
  for (const a of ps) map[a.kind] = { data: a.data, createdAt: a.createdAt };
  res.json(map);
});

app.post('/api/grade', wrap(async (req, res) => {
  const { mode, item, answer } = req.body || {};
  if (!answer || !String(answer).trim()) return res.status(400).json({ error: '답안이 비었습니다.' });
  const { system, user } = buildGrade({ mode, item: item || {}, answer });
  const result = await chatJson({ system, messages: [{ role: 'user', content: user }], maxTokens: 1500, temperature: 0.2 });
  res.json(result);
}));

// ---------------- 단어/개념 암기 SRS (간격 반복) ----------------
const SRS_DAYS = [1, 3, 7, 14, 30, 60];
app.post('/api/notebooks/:id/srs/add', wrap((req, res) => {
  const cards = req.body?.cards || [];
  const seen = new Set(store.list('srs').filter((s) => s.notebookId === req.params.id).map((s) => (s.front || '').trim().toLowerCase()));
  let added = 0;
  for (const c of cards) {
    const key = (c.front || '').trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    store.insert('srs', { id: newId(), notebookId: req.params.id, front: c.front, back: c.back, hint: c.hint || '', box: 0, dueAt: Date.now(), createdAt: Date.now() });
    added++;
  }
  res.json({ added });
}));
app.get('/api/notebooks/:id/srs', (req, res) => {
  const all = store.list('srs').filter((s) => s.notebookId === req.params.id);
  res.json({ total: all.length, due: all.filter((s) => s.dueAt <= Date.now()).length });
});
app.get('/api/notebooks/:id/srs/due', (req, res) => {
  res.json(store.list('srs').filter((s) => s.notebookId === req.params.id && s.dueAt <= Date.now()).sort((a, b) => a.dueAt - b.dueAt));
});
app.post('/api/srs/:cardId/review', wrap((req, res) => {
  const card = store.findById('srs', req.params.cardId);
  if (!card) return res.status(404).json({ error: '카드 없음' });
  if (req.body?.result === 'good') {
    const box = Math.min((card.box || 0) + 1, SRS_DAYS.length);
    store.update('srs', card.id, { box, dueAt: Date.now() + (SRS_DAYS[box - 1] || 60) * 86400000 });
  } else {
    store.update('srs', card.id, { box: 0, dueAt: Date.now() + 10 * 60000 }); // 10분 뒤 다시
  }
  res.json({ ok: true });
}));
app.delete('/api/srs/:cardId', wrap((req, res) => { store.remove('srs', req.params.cardId); res.json({ ok: true }); }));

// ---------------- 오답노트 ----------------
app.post('/api/notebooks/:id/wrong', wrap((req, res) => {
  const b = req.body || {};
  store.insert('wrong', { id: newId(), notebookId: req.params.id, question: b.question || '', passage: b.passage || '', your: b.your || '', correct: b.correct || '', explanation: b.explanation || '', skill: b.skill || '', createdAt: Date.now() });
  res.json({ ok: true });
}));
app.get('/api/notebooks/:id/wrong', (req, res) => {
  res.json(store.list('wrong').filter((w) => w.notebookId === req.params.id).sort((a, b) => b.createdAt - a.createdAt));
});
app.delete('/api/wrong/:wid', wrap((req, res) => { store.remove('wrong', req.params.wid); res.json({ ok: true }); }));

export function startServer(port = process.env.PORT || 4321) {
  // 127.0.0.1 전용 바인딩: 개인 로컬 앱이라 같은 네트워크의 다른 기기가
  // API 키·학습 데이터에 접근하지 못하게 막는다.
  return app.listen(port, '127.0.0.1', () => {
    console.log(`\n✨ 인문 마스터 실행 중 → http://localhost:${port}\n`);
  });
}

// `node server.js`로 직접 실행할 때만 자동 시작 (Electron에선 import 후 startServer 호출)
const isDirect = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirect) startServer();
