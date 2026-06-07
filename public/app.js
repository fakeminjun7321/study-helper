// ---------- 작은 헬퍼 ----------
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// AI 응답이 배열이면 그대로, {items:[...]}/{cards:[...]} 같은 객체면 첫 배열 속성을 꺼낸다.
// (OpenAI json 모드는 최상위 배열을 못 만들어 객체로 감싸므로 공급자 무관하게 안전 처리)
const firstArray = (d) => {
  if (Array.isArray(d)) return d;
  if (d && typeof d === 'object') { for (const v of Object.values(d)) if (Array.isArray(v)) return v; }
  return [];
};

async function api(method, url, body, isForm) {
  const opt = { method, headers: {} };
  if (isForm) opt.body = body;
  else if (body !== undefined) { opt.headers['content-type'] = 'application/json'; opt.body = JSON.stringify(body); }
  const res = await fetch(url, opt);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `요청 실패 (${res.status})`);
  return data;
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 2600);
}

// ---------- 상태 ----------
const state = { notebooks: [], current: null, tab: 'sources', poll: null, studio: null, studioView: null, practiceView: null };

// ---------- 설정 / 공급자 표시 ----------
async function refreshProviderPill() {
  try {
    const s = await api('GET', '/api/settings');
    const names = { anthropic: 'Claude', openai: 'OpenAI', ollama: 'Ollama' };
    const model = s[s.provider]?.model || '';
    $('#providerPill').textContent = `${names[s.provider]} · ${model}`;
  } catch { $('#providerPill').textContent = '설정 필요'; }
}

// ---------- 노트북 사이드바 ----------
async function loadNotebooks() {
  state.notebooks = await api('GET', '/api/notebooks');
  const list = $('#notebookList');
  list.innerHTML = '';
  if (!state.notebooks.length) {
    list.innerHTML = '<div style="color:var(--muted);font-size:13px;padding:8px 4px">아직 노트북이 없어.</div>';
  }
  for (const nb of state.notebooks) {
    const el = document.createElement('button');
    el.className = 'nb-item' + (state.current?.id === nb.id ? ' active' : '');
    el.innerHTML = `<span class="t">${esc(nb.title)}</span>
      <span class="m"><span class="subject-badge ${nb.subject}">${nb.subject === 'english' ? '영어' : '국어'}</span> 소스 ${nb.sourceCount}개</span>`;
    el.onclick = () => selectNotebook(nb.id);
    list.appendChild(el);
  }
}

async function selectNotebook(id) {
  stopPoll();
  state.current = await api('GET', `/api/notebooks/${id}`);
  state.tab = 'sources';
  state.studio = null; state.studioView = null; state.practiceView = null; state.practice = null;
  await loadNotebooks();
  renderMain();
}

// ---------- 메인 렌더 ----------
function renderMain() {
  window.speechSynthesis?.cancel(); // 화면 전환 시 읽던 음성 중단
  const nb = state.current;
  const main = $('#main');
  if (!nb) { main.innerHTML = ''; main.appendChild(emptyState()); return; }
  main.innerHTML = `
    <div class="nb-header" style="display:flex;align-items:center;justify-content:space-between;gap:12px">
      <h1><span class="subject-badge ${nb.subject}">${nb.subject === 'english' ? '영어' : '국어'}</span> ${esc(nb.title)}</h1>
      <button class="btn btn-ghost" id="deleteNbBtn" title="노트북 삭제">🗑 삭제</button>
    </div>
    <div class="tabs">
      <button class="tab" data-tab="sources">소스</button>
      <button class="tab" data-tab="chat">채팅</button>
      <button class="tab" data-tab="studio">스튜디오</button>
      <button class="tab" data-tab="practice">연습</button>
      <button class="tab" data-tab="review">복습</button>
    </div>
    <div class="tab-body" id="tabBody"></div>`;
  $$('.tab', main).forEach((t) => {
    t.classList.toggle('active', t.dataset.tab === state.tab);
    t.onclick = () => { state.tab = t.dataset.tab; renderMain(); };
  });
  $('#deleteNbBtn').onclick = async () => {
    if (!confirm(`"${nb.title}" 노트북을 삭제할까? 소스·생성물도 함께 지워져.`)) return;
    await api('DELETE', `/api/notebooks/${nb.id}`);
    state.current = null; stopPoll();
    await loadNotebooks();
    renderMain();
  };
  if (state.tab === 'sources') renderSources();
  if (state.tab === 'chat') renderChat();
  if (state.tab === 'studio') renderStudio();
  if (state.tab === 'practice') renderPractice();
  if (state.tab === 'review') renderReview();
}

function emptyState() {
  const d = document.createElement('div');
  d.className = 'empty';
  d.innerHTML = `<div class="empty-emoji">📖</div><h2>왼쪽에서 노트북을 만들거나 골라줘</h2>
    <p>국어/영어 학습지를 올리면 분석해서 채팅·퀴즈로 공부할 수 있어.</p>`;
  return d;
}

// ---------- 소스 탭 ----------
function renderSources() {
  const body = $('#tabBody');
  const nb = state.current;
  body.innerHTML = `
    <div class="dropzone" id="dropzone">📎 학습지(PDF·이미지·텍스트) 또는 🎧 수업 녹음(mp3·m4a·wav)을 끌어다 놓거나 클릭
      <input type="file" id="fileInput" hidden multiple accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.md,.mp3,.m4a,.wav,.aac,.ogg,.opus,.flac,.aiff,.aif,.m4b,.webm,.mp4" />
    </div>
    <div class="source-list" id="sourceList"></div>
    <div id="extractView"></div>`;
  const dz = $('#dropzone'), fi = $('#fileInput');
  dz.onclick = () => fi.click();
  fi.onchange = () => { for (const f of fi.files) uploadFile(f); fi.value = ''; };
  dz.ondragover = (e) => { e.preventDefault(); dz.classList.add('drag'); };
  dz.ondragleave = () => dz.classList.remove('drag');
  dz.ondrop = (e) => { e.preventDefault(); dz.classList.remove('drag'); for (const f of e.dataTransfer.files) uploadFile(f); };
  renderSourceList();
}

function renderSourceList() {
  const list = $('#sourceList');
  if (!list) return;
  const sources = state.current.sources || [];
  list.innerHTML = '';
  if (!sources.length) { list.innerHTML = '<div style="color:var(--muted);padding:8px 2px">아직 소스가 없어.</div>'; return; }
  for (const s of sources) {
    const isAudio = /audio|m4a|mpeg|mp4|wav|ogg|opus|flac/i.test(s.mimetype) || /\.(mp3|m4a|wav|aac|ogg|opus|flac|aiff|aif|m4b|webm|mp4)$/i.test(s.originalName);
    const icon = isAudio ? '🎧' : /pdf/.test(s.mimetype) ? '📕' : /image/.test(s.mimetype) ? '🖼️' : '📄';
    const statusHtml = s.status === 'processing'
      ? '<span class="status processing"><span class="spin">⏳</span> 분석 중…</span>'
      : s.status === 'ready' ? '<span class="status ready">완료</span>'
      : `<span class="status error">실패</span>`;
    const card = document.createElement('div');
    card.className = 'source-card';
    card.innerHTML = `<span class="icon">${icon}</span>
      <div class="grow"><div class="name">${esc(s.originalName)}</div>
        <div class="sub">${(s.size / 1024).toFixed(0)} KB ${s.status === 'error' ? '· ' + esc(s.error || '') : ''}</div></div>
      ${statusHtml}
      <button class="btn btn-ghost" data-act="view" ${s.status !== 'ready' ? 'disabled' : ''}>보기</button>
      <button class="btn btn-ghost" data-act="del">✕</button>`;
    card.querySelector('[data-act="del"]').onclick = () => deleteSource(s.id);
    const vb = card.querySelector('[data-act="view"]');
    if (vb) vb.onclick = () => viewExtraction(s.id);
    list.appendChild(card);
  }
  const anyProcessing = sources.some((s) => s.status === 'processing');
  if (anyProcessing) startPoll(); else stopPoll();
}

async function uploadFile(file) {
  const fd = new FormData();
  fd.append('file', file);
  try {
    const src = await api('POST', `/api/notebooks/${state.current.id}/sources`, fd, true);
    state.current.sources = state.current.sources || [];
    state.current.sources.push(src);
    renderSourceList();
    toast(`업로드: ${file.name} — 분석 시작`);
  } catch (e) { toast('업로드 실패: ' + e.message); }
}

async function deleteSource(id) {
  await api('DELETE', `/api/sources/${id}`);
  state.current.sources = state.current.sources.filter((s) => s.id !== id);
  renderSourceList();
  $('#extractView').innerHTML = '';
}

async function viewExtraction(id) {
  const s = await api('GET', `/api/sources/${id}`);
  $('#extractView').innerHTML = `<div class="extract-view"><pre>${esc(extractionToText(s.extraction))}</pre></div>`;
  $('#extractView').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function extractionToText(ex) {
  if (!ex) return '(추출 결과 없음)';
  const L = [];
  if (ex.title) L.push(`■ ${ex.title}`);
  if (ex.page_summary) L.push(`\n요약: ${ex.page_summary}`);
  if (ex.transcript) L.push(`\n[수업 녹음 전사]\n${ex.transcript}`);
  for (const w of ex.works || []) {
    L.push('\n────────────');
    L.push(`【작품】 ${w.work_title || ''}${w.author ? ' / ' + w.author : ''}${w.kind ? ' (' + w.kind + ')' : ''}`);
    if (w.text) L.push(`\n${w.text}`);
    if (w.modern_paraphrase) L.push(`\n[현대어 풀이]\n${w.modern_paraphrase}`);
    if (w.annotations?.length) { L.push('\n[표시어·함축 의미 (수업 필기)]'); for (const a of w.annotations) L.push(`  · ${a.marker || ''} "${a.target || ''}" → ${a.note || ''}`); }
    if (w.student_notes) L.push(`\n[수업 필기 분석]\n${w.student_notes}`);
  }
  if (ex.vocab?.length) { L.push('\n【어휘】'); for (const v of ex.vocab) L.push(`  · ${v.term}${v.meaning ? ': ' + v.meaning : ''}`); }
  if (ex.activities?.length) { L.push('\n【활동·질문】'); for (const a of ex.activities) L.push(`  · ${a}`); }
  return L.join('\n');
}

function startPoll() {
  if (state.poll) return;
  state.poll = setInterval(async () => {
    if (!state.current) return stopPoll();
    try {
      const fresh = await api('GET', `/api/notebooks/${state.current.id}`);
      state.current.sources = fresh.sources;
      if (state.tab === 'sources') renderSourceList();
    } catch {}
  }, 2500);
}
function stopPoll() { if (state.poll) { clearInterval(state.poll); state.poll = null; } }

// ---------- 채팅 탭 ----------
async function renderChat() {
  const body = $('#tabBody');
  body.innerHTML = `<div class="chat-wrap">
    <div class="chat-log" id="chatLog"></div>
    <div class="chat-input">
      <textarea id="chatText" placeholder="학습지 내용을 물어봐. 예) 사미인곡 화자의 정서가 뭐야? / 이 시의 표현법 정리해줘"></textarea>
      <button class="btn btn-primary" id="chatSend">보내기</button>
    </div></div>`;
  const log = $('#chatLog');
  const history = await api('GET', `/api/notebooks/${state.current.id}/chat`);
  for (const m of history) appendMsg(m.role, m.content);
  if (!history.length) appendMsg('assistant', '안녕! 이 노트북의 학습지를 바탕으로 도와줄게. 뭐가 궁금해?');
  log.scrollTop = log.scrollHeight;

  const ta = $('#chatText');
  const send = async () => {
    const msg = ta.value.trim();
    if (!msg) return;
    ta.value = '';
    appendMsg('user', msg);
    const thinking = appendMsg('assistant', '…');
    try {
      const { reply } = await api('POST', `/api/notebooks/${state.current.id}/chat`, { message: msg });
      thinking.textContent = reply;
    } catch (e) { thinking.textContent = '에러: ' + e.message; }
    $('#chatLog').scrollTop = $('#chatLog').scrollHeight;
  };
  $('#chatSend').onclick = send;
  ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } };
}

function appendMsg(role, text) {
  const log = $('#chatLog');
  const el = document.createElement('div');
  el.className = 'msg ' + role;
  el.textContent = text;
  log.appendChild(el);
  log.scrollTop = log.scrollHeight;
  return el;
}

// ---------- 스튜디오 탭 ----------
const STUDIO_TILES = [
  { kind: 'report', icon: '📝', name: '보고서', color: '#fff7ed', desc: '한 장 복습 정리' },
  { kind: 'mindmap', icon: '🗺️', name: '마인드맵', color: '#f5f3ff', desc: '구조 한눈에' },
  { kind: 'flashcards', icon: '🃏', name: '플래시카드', color: '#fef2f2', desc: '뒤집어 암기' },
  { kind: 'table', icon: '🧮', name: '데이터 표', color: '#eef6ff', desc: '비교 정리표' },
  { kind: 'quiz', icon: '❓', name: '퀴즈', color: '#ecfeff', desc: '내신 예상문제' },
  { kind: 'audio', icon: '🎧', name: 'AI 오디오 개요', color: '#eef2ff', desc: '대화/혼자 설명 (읽어줌)' },
  { kind: 'slides', icon: '🖼️', name: '슬라이드 자료', color: '#f0fdf4', desc: 'AI 그림 슬라이드' },
  { kind: 'infographic', icon: '📊', name: '인포그래픽', color: '#fef3f2', desc: 'AI 인포그래픽 이미지' },
  { kind: 'cloze', icon: '⬜', name: '빈칸 복원', color: '#fefce8', desc: '필기 핵심어 빈칸 채우기' },
];
const PDF_KINDS = ['report', 'quiz', 'table', 'cloze'];

async function renderStudio() {
  const body = $('#tabBody');
  body.innerHTML = `<div id="studioRoot" style="color:var(--muted)">불러오는 중…</div>`;
  try { state.studio = await api('GET', `/api/notebooks/${state.current.id}/studio`); }
  catch { state.studio = {}; }
  if (state.studioView) openArtifact(state.studioView);
  else renderStudioGrid();
}

function renderStudioGrid() {
  state.studioView = null;
  const root = $('#studioRoot');
  root.innerHTML = `<div class="studio-grid"></div>`;
  const grid = root.querySelector('.studio-grid');
  for (const t of STUDIO_TILES) {
    const has = state.studio?.[t.kind];
    const tile = document.createElement('button');
    tile.className = 'studio-tile' + (t.soon ? ' soon' : '');
    tile.style.background = t.color;
    tile.innerHTML = `<div class="st-icon">${t.icon}</div>
      <div class="st-name">${t.name}</div>
      <div class="st-desc">${t.soon ? '곧 추가' : (has ? '✓ 생성됨 · 보기' : (t.desc || ''))}</div>`;
    if (t.soon) tile.disabled = true; else tile.onclick = () => openArtifact(t.kind);
    grid.appendChild(tile);
  }
}

// ---------- NotebookLM식 맞춤설정 ----------
const LEN_OPTS = [{ v: 'short', label: '짧게' }, { v: 'default', label: '기본' }, { v: 'long', label: '길게' }];
const CUSTOMIZE = {
  // 스튜디오
  report: { segs: [{ key: 'length', label: '길이', def: 'default', opts: LEN_OPTS }], instr: '예: 오차·근거 위주로 / 표를 많이 넣어서' },
  mindmap: { segs: [], instr: '예: 핵심 개념만 / 인물 관계 중심으로' },
  flashcards: { nums: [{ key: 'count', label: '카드 수', def: 20, min: 1, max: 60 }], segs: [{ key: 'difficulty', label: '난이도', def: '보통', opts: [{ v: '쉬움' }, { v: '보통' }, { v: '어려움' }] }], instr: '예: 한자 어휘 위주로 / 앞면은 짧게' },
  table: { segs: [], instr: '예: 작품 비교표로 / 시어별 의미표로' },
  quiz: { nums: [{ key: 'count', label: '문항 수', def: 12, min: 1, max: 40 }], segs: [{ key: 'difficulty', label: '난이도', def: '내신 실전', opts: [{ v: '기본' }, { v: '내신 실전' }, { v: '고난도' }] }], instr: '예: 서술형 많이 / 화자 정서 위주로' },
  audio: { segs: [{ key: 'mode', label: '형식', def: 'dialogue', opts: [{ v: 'dialogue', label: '대화(2명)' }, { v: 'solo', label: '혼자 설명' }] }, { key: 'length', label: '길이', def: 'default', opts: LEN_OPTS }], instr: '예: 표현법 위주로 설명해줘' },
  slides: { segs: [{ key: 'format', label: '형식', def: 'detailed', opts: [{ v: 'detailed', label: '자세한 자료' }, { v: 'presenter', label: '발표자용' }] }, { key: 'length', label: '길이', def: 'default', opts: LEN_OPTS }], instr: '예: 단계별 안내 중심, 초보자용' },
  infographic: { segs: [{ key: 'orientation', label: '방향', def: 'portrait', opts: [{ v: 'landscape', label: '가로' }, { v: 'portrait', label: '세로' }, { v: 'square', label: '정사각형' }] }, { key: 'detail', label: '세부정보', def: '표준', opts: [{ v: '간결' }, { v: '표준' }, { v: '상세' }] }, { key: 'style', label: '스타일', def: 'auto', opts: [{ v: 'auto', label: '자동' }, { v: 'cute', label: '귀여움' }, { v: 'clay', label: '클레이' }, { v: 'sketch', label: '스케치' }, { v: 'anime', label: '애니' }, { v: 'editorial', label: '에디토리얼' }] }], instr: '예: 파란 톤으로, 통계 3개 강조' },
  cloze: { nums: [{ key: 'count', label: '문항 수', def: 12, min: 1, max: 40 }], segs: [], instr: '예: 수업 필기 핵심어 위주로' },
  // 연습 (count/작품은 헤더에서 고르고, 여기선 자유 설명만)
  grammar: { instr: '예: 관계사·시제 위주로 / 더 어렵게' }, blank: { instr: '예: 연결어 빈칸 위주로' }, wordctx: { instr: '예: 헷갈리는 어휘 위주로' },
  theme: { instr: '예: 제목 고르기 위주로' }, comprehension: { instr: '예: 불일치 문제 위주로' },
  translate: { instr: '예: 관계대명사 포함 / 짧은 문장으로' }, order: { instr: '예: 더 짧은 문장으로' }, keyword: { instr: '예: 교과서 핵심표현 위주로' },
  vocab: { instr: '예: 한자어 위주로 / 예문 포함' }, essay: { instr: '예: 화자 정서·태도 위주로' }, implied: { instr: '예: 색채어 상징 위주로' },
  device: { instr: '예: 반어·역설 위주로' }, speaker: { instr: '예: 화자 태도 변화 위주로' }, flow: { instr: '예: 시상 전개 방식 위주로' },
  compare: { instr: '예: 전통 계승 관점으로' }, classical: { instr: '예: 어려운 고어 위주로' }, workquiz: { instr: '예: 줄거리·사건 순서 위주로' },
};
function renderCustomize(kind) {
  const c = CUSTOMIZE[kind];
  if (!c) return '';
  let h = '<div class="customize">';
  for (const n of c.nums || []) {
    h += `<div class="cz-row"><span class="cz-label">${n.label}</span>
      <input type="number" class="cz-num" data-key="${n.key}" value="${n.def}" min="${n.min ?? 1}" max="${n.max ?? 60}" /></div>`;
  }
  for (const s of c.segs || []) {
    h += `<div class="cz-row"><span class="cz-label">${s.label}</span><div class="seg cz-seg" data-key="${s.key}">`;
    for (const o of s.opts) h += `<button type="button" data-v="${o.v}" class="${String(o.v) === String(s.def) ? 'active' : ''}">${o.label ?? o.v}</button>`;
    h += '</div></div>';
  }
  h += `<div class="cz-row cz-instr-row"><span class="cz-label">맞춤 설명 <span class="cz-opt">(선택)</span></span>
    <textarea class="cz-instr" rows="2" placeholder="${esc(c.instr || '원하는 스타일·강조점·청중을 적어줘')}"></textarea></div></div>`;
  return h;
}
function wireCustomize() {
  $$('.cz-seg button').forEach((b) => (b.onclick = () => {
    [...b.parentElement.children].forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
  }));
}
function collectCustomOptions(kind) {
  const options = {};
  $$('.cz-num').forEach((inp) => {
    const raw = parseInt(inp.value, 10);
    const min = +inp.min || 1, max = +inp.max || 60;
    options[inp.dataset.key] = Math.min(max, Math.max(min, Number.isFinite(raw) ? raw : (+inp.defaultValue || min)));
  });
  $$('.cz-seg').forEach((seg) => {
    const key = seg.dataset.key;
    const active = seg.querySelector('button.active');
    if (active) { let v = active.dataset.v; if (key === 'count') v = +v; options[key] = v; }
  });
  const instr = $('.cz-instr')?.value.trim();
  if (instr) options.instructions = instr;
  return options;
}

function openArtifact(kind) {
  state.studioView = kind;
  const tile = STUDIO_TILES.find((t) => t.kind === kind);
  const saved = state.studio?.[kind]?.data;
  $('#studioRoot').innerHTML = `
    <div class="studio-head">
      <button class="btn btn-ghost" id="stBack">← 스튜디오</button>
      <h2>${tile.icon} ${tile.name}</h2>
      <span class="spacer"></span>
      ${PDF_KINDS.includes(kind) ? `<button class="btn btn-ghost" id="stPdf">🖨 PDF</button>` : ''}
      <button class="btn btn-primary" id="stGen">${saved ? '다시 생성' : '생성'}</button>
      <span id="stStatus" style="color:var(--muted);font-size:13px"></span>
    </div>
    ${renderCustomize(kind)}
    <div id="stResult"></div>`;
  wireCustomize();
  $('#stBack').onclick = renderStudioGrid;
  $('#stGen').onclick = () => runArtifact(kind);
  const pdfBtn = $('#stPdf');
  if (pdfBtn) pdfBtn.onclick = () => exportArtifactPDF(kind);
  if (saved) renderArtifact(kind, saved);
}

async function runArtifact(kind) {
  const btn = $('#stGen'); btn.disabled = true;
  $('#stStatus').textContent = '생성 중… (10~40초)';
  try {
    const options = collectCustomOptions(kind);
    const { data } = await api('POST', `/api/notebooks/${state.current.id}/studio`, { kind, options });
    state.studio = state.studio || {}; state.studio[kind] = { data };
    $('#stStatus').textContent = '완료';
    renderArtifact(kind, data);
  } catch (e) {
    $('#stStatus').textContent = '';
    $('#stResult').innerHTML = `<div class="q-card" style="color:var(--err)">생성 실패: ${esc(e.message)}</div>`;
  } finally { btn.disabled = false; }
}

function renderArtifact(kind, data) {
  const r = $('#stResult');
  if (kind === 'report') { r.innerHTML = `<div class="report-view">${marked.parse(data.markdown || '')}</div>`; return; }
  if (kind === 'mindmap') return renderMindmap(r, data);
  if (kind === 'flashcards') return renderFlashcards(r, data);
  if (kind === 'table') return renderTable(r, data);
  if (kind === 'audio') return renderAudioOverview(r, data);
  if (kind === 'slides') return renderSlides(r, data);
  if (kind === 'infographic') return renderInfographic(r, data);
  if (kind === 'cloze') return renderCloze(r, data);
  if (kind === 'quiz') { r.innerHTML = ''; (data.questions || []).forEach((q, i) => r.appendChild(quizCard(q, i + 1))); }
}

// 빈칸 복원: ____ 를 입력칸으로
function renderCloze(root, items) {
  const list = firstArray(items);
  root.innerHTML = '';
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  list.forEach((it, i) => {
    const card = document.createElement('div'); card.className = 'q-card';
    const parts = (it.sentence || '').split('____');
    const html = parts.map((p, idx) => esc(p) + (idx < parts.length - 1 ? `<input class="cloze-input">` : '')).join('');
    card.innerHTML = `<div class="q-head"><span class="q-num">${i + 1}</span></div>
      <div class="cloze-sentence">${html}</div>
      <div style="margin-top:8px;display:flex;gap:8px">
        <button class="btn btn-primary btn-check">확인</button>
        ${it.hint ? `<button class="btn btn-ghost btn-hint">힌트</button>` : ''}
      </div><div class="explain"></div>`;
    const inp = card.querySelector('.cloze-input');
    card.querySelector('.btn-check').onclick = () => {
      const ok = norm(inp && inp.value) === norm(it.answer);
      if (inp) { inp.classList.toggle('correct', ok); inp.classList.toggle('wrong', !ok); }
      const ex = card.querySelector('.explain'); ex.classList.add('show');
      ex.innerHTML = ok ? `<span style="color:var(--ok);font-weight:700">정답!</span>`
        : `<span style="color:var(--err);font-weight:700">정답:</span> ${esc(it.answer || '')}`;
    };
    const hb = card.querySelector('.btn-hint');
    if (hb) hb.onclick = () => { const ex = card.querySelector('.explain'); ex.classList.add('show'); ex.innerHTML = `힌트: ${esc(it.hint)}`; };
    root.appendChild(card);
  });
}

// PDF 내보내기 (브라우저 인쇄 → PDF로 저장)
function exportToPDF(title, bodyHtml) {
  const w = window.open('', '_blank');
  if (!w) return toast('팝업을 허용해줘');
  w.document.write(`<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>${esc(title)}</title>
    <style>body{font-family:-apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;padding:32px;line-height:1.65;color:#1c2430;max-width:820px;margin:auto}
    h1{font-size:22px}h2{font-size:18px;border-bottom:1px solid #ddd;padding-bottom:4px;margin-top:22px}h3{font-size:15px}
    table{border-collapse:collapse;width:100%;margin:10px 0}th,td{border:1px solid #ccc;padding:6px 10px;text-align:left}th{background:#f3f4f7}
    .q{margin-bottom:12px}.num{font-weight:700;color:#4f46e5}ul{padding-left:20px}img{max-width:100%}</style></head>
    <body>${bodyHtml}<script>setTimeout(function(){window.print();},350)<\/script></body></html>`);
  w.document.close();
}

function exportArtifactPDF(kind) {
  const data = state.studio?.[kind]?.data;
  if (!data) return toast('먼저 생성해줘');
  const tile = STUDIO_TILES.find((t) => t.kind === kind);
  let body = `<h1>${esc((state.current && state.current.title) || '')} — ${esc(tile?.name || '')}</h1>`;
  if (kind === 'report') body += marked.parse(data.markdown || '');
  else if (kind === 'quiz') {
    const qs = data.questions || [];
    body += qs.map((q, i) => `<div class="q"><span class="num">Q${i + 1}</span> ${esc(q.prompt)}${q.passage ? `<br><i>${esc(q.passage)}</i>` : ''}<br>${(q.choices || []).map(esc).join('<br>')}</div>`).join('');
    body += `<h2>정답 · 해설</h2>` + qs.map((q, i) => `<div class="q"><span class="num">Q${i + 1}</span> 정답: ${q.answer_index != null ? ('①②③④⑤'[q.answer_index] || '') : ''} ${esc(q.answer || '')}<br>${esc(q.explanation || '')}</div>`).join('');
  } else if (kind === 'table') {
    body += `<h2>${esc(data.title || '')}</h2><table><tr>${(data.headers || []).map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${(data.rows || []).map((r) => `<tr>${(r || []).map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`;
  } else if (kind === 'cloze') {
    const list = firstArray(data);
    body += list.map((it, i) => `<div class="q"><span class="num">${i + 1}</span> ${esc(it.sentence || '')}<br><b>정답:</b> ${esc(it.answer || '')}</div>`).join('');
  }
  exportToPDF(tile?.name || 'export', body);
}

// 슬라이드 자료: 이미지 + 제목 + 요점, 슬라이드쇼
function renderSlides(root, data) {
  const slides = data.slides || []; let i = 0;
  root.innerHTML = `<div class="slides-view">
    <div class="slide-stage" id="slideStage"></div>
    <div class="fc-controls">
      <button class="btn btn-ghost" id="slPrev">← 이전</button>
      <span id="slCount"></span>
      <button class="btn btn-ghost" id="slNext">다음 →</button>
    </div></div>`;
  const stage = $('#slideStage');
  const show = () => {
    const s = slides[i] || {};
    stage.innerHTML = `
      ${s.image_url ? `<img class="slide-img" src="${s.image_url}" alt="">`
        : s.image_error ? `<div class="slide-noimg">🖼️ ${esc(s.image_error)}</div>` : ''}
      <h3 class="slide-title">${esc(s.title || '')}</h3>
      <ul class="slide-bullets">${(s.bullets || []).map((b) => `<li>${esc(b)}</li>`).join('')}</ul>`;
    $('#slCount').textContent = `${slides.length ? i + 1 : 0} / ${slides.length}`;
  };
  $('#slPrev').onclick = () => { i = (i - 1 + slides.length) % slides.length; show(); };
  $('#slNext').onclick = () => { i = (i + 1) % slides.length; show(); };
  show();
}

// 인포그래픽: 세로 이미지 + 텍스트 요약
function renderInfographic(root, data) {
  root.innerHTML = `<div class="info-view">
    <div class="info-img-wrap">
      ${data.image_url ? `<img class="info-img" src="${data.image_url}" alt="">`
        : `<div class="slide-noimg">🖼️ ${esc(data.image_error || '이미지 없음')}</div>`}
    </div>
    <div class="info-text">
      <h3>${esc(data.title || '')}</h3>
      ${(data.sections || []).map((s) => `<div class="info-sec"><b>${esc(s.heading || '')}</b>
        <ul>${(s.points || []).map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>`).join('')}
    </div></div>`;
}

// AI 오디오 개요: 대본 + 브라우저 TTS(Web Speech) 재생 — 로컬 OS 음성 사용
function renderAudioOverview(root, data) {
  const turns = data.turns || [];
  root.innerHTML = `<div class="audio-view">
    <div class="audio-bar">
      <button class="btn btn-primary" id="ttsPlay">▶ 재생</button>
      <button class="btn btn-ghost" id="ttsStop">■ 정지</button>
      <span id="ttsState" style="color:var(--muted);font-size:13px"></span>
    </div>
    ${data.title ? `<h3 style="margin:14px 0 10px">${esc(data.title)}</h3>` : ''}
    <div class="audio-script">${turns.map((t, i) =>
      `<div class="turn ${t.speaker === 'B' ? 'b' : 'a'}" data-i="${i}"><span class="spk">${t.speaker === 'B' ? '🙋 B' : '🎙️ A'}</span> ${esc(t.text)}</div>`).join('')}</div>
  </div>`;
  setupTTS(turns);
}

function setupTTS(turns) {
  const synth = window.speechSynthesis;
  const state = $('#ttsState');
  if (!synth) { state.textContent = '이 브라우저는 음성 읽기를 지원하지 않아.'; return; }
  let vA, vB;
  const pick = () => {
    const voices = synth.getVoices();
    const ko = voices.filter((v) => /^ko/i.test(v.lang));
    vA = ko[0] || voices[0]; vB = ko[1] || ko[0] || voices[0];
  };
  pick();
  synth.onvoiceschanged = pick;
  let idx = 0, playing = false;
  const hl = (i) => { $$('.turn').forEach((t) => t.classList.remove('active')); const el = $(`.turn[data-i="${i}"]`); if (el) { el.classList.add('active'); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } };
  const speakFrom = (i) => {
    if (i >= turns.length) { playing = false; idx = 0; state.textContent = '끝'; $('#ttsPlay').textContent = '▶ 재생'; return; }
    idx = i;
    const t = turns[i];
    const u = new SpeechSynthesisUtterance(t.text);
    u.lang = 'ko-KR'; u.voice = t.speaker === 'B' ? vB : vA; u.rate = 1.02; u.pitch = t.speaker === 'B' ? 1.12 : 0.95;
    u.onstart = () => hl(i);
    u.onend = () => { if (playing) speakFrom(i + 1); };
    synth.speak(u);
  };
  $('#ttsPlay').onclick = () => {
    if (playing) { synth.cancel(); playing = false; $('#ttsPlay').textContent = '▶ 이어서'; state.textContent = '일시정지'; return; }
    playing = true; $('#ttsPlay').textContent = '⏸ 일시정지'; state.textContent = '재생 중 (브라우저 음성)';
    synth.cancel(); speakFrom(idx);
  };
  $('#ttsStop').onclick = () => { synth.cancel(); playing = false; idx = 0; $('#ttsPlay').textContent = '▶ 재생'; state.textContent = ''; $$('.turn').forEach((t) => t.classList.remove('active')); };
}

// 마인드맵: 접이식 트리
function renderMindmap(root, data) {
  root.innerHTML = '<div class="mindmap"></div>';
  root.querySelector('.mindmap').appendChild(mindNode(data, 0));
}
function mindNode(node, depth) {
  const el = document.createElement('div');
  el.className = 'mind-node depth-' + Math.min(depth, 4);
  const kids = node.children || [];
  const label = document.createElement('div');
  label.className = 'mind-label';
  label.innerHTML = `${kids.length ? '<span class="mind-toggle">▾</span>' : '<span class="mind-dot">•</span>'}<span>${esc(node.title || '')}</span>`;
  el.appendChild(label);
  if (kids.length) {
    const cw = document.createElement('div');
    cw.className = 'mind-children';
    kids.forEach((k) => cw.appendChild(mindNode(k, depth + 1)));
    el.appendChild(cw);
    const tog = label.querySelector('.mind-toggle');
    tog.onclick = () => {
      const hidden = cw.style.display === 'none';
      cw.style.display = hidden ? '' : 'none';
      tog.textContent = hidden ? '▾' : '▸';
    };
  }
  return el;
}

// 플래시카드: 뒤집기
function renderFlashcards(root, cards) {
  const list = firstArray(cards);
  let i = 0;
  const added = new Set(); // 단어장(SRS)에 넣은 카드 인덱스
  root.innerHTML = `<div class="fc-wrap">
    <div class="fc-card" id="fcCard"><div class="fc-inner">
      <div class="fc-face fc-front"></div><div class="fc-face fc-back"></div></div></div>
    <div class="fc-controls">
      <button class="btn btn-ghost" id="fcPrev">← 이전</button>
      <span id="fcCount"></span>
      <button class="btn btn-ghost" id="fcNext">다음 →</button>
    </div>
    <div class="fc-hint">카드를 클릭하면 뒤집혀</div>
    <div class="fc-judge">
      <button class="btn btn-ghost" id="fcKnow">✓ 알아요 (넘기기)</button>
      <button class="btn btn-primary" id="fcDont">✗ 몰라요 · 단어장에 추가</button>
    </div>
    <div class="fc-srs-status" id="fcStatus"></div>
    </div>`;
  const card = $('#fcCard');
  const updateStatus = () => {
    $('#fcStatus').textContent = added.size
      ? `📚 모르는 단어 ${added.size}개를 단어장에 담았어 — 복습 탭에서 간격 반복으로 외워`
      : '모르는 단어는 "몰라요"로 단어장에 담아둬 (복습 탭에서 반복)';
  };
  const show = () => {
    const c = list[i] || {};
    card.classList.remove('flipped');
    card.querySelector('.fc-front').textContent = c.front || '';
    card.querySelector('.fc-back').innerHTML = `${esc(c.back || '')}${c.hint ? `<div class="fc-tip">힌트: ${esc(c.hint)}</div>` : ''}`;
    $('#fcCount').textContent = `${list.length ? i + 1 : 0} / ${list.length}`;
    const dont = $('#fcDont');
    if (added.has(i)) { dont.textContent = '✓ 단어장에 있음'; dont.disabled = true; }
    else { dont.textContent = '✗ 몰라요 · 단어장에 추가'; dont.disabled = false; }
  };
  const advance = () => { if (list.length) { i = (i + 1) % list.length; show(); } };
  card.onclick = () => card.classList.toggle('flipped');
  $('#fcPrev').onclick = () => { i = (i - 1 + list.length) % list.length; show(); };
  $('#fcNext').onclick = advance;
  $('#fcKnow').onclick = advance;
  $('#fcDont').onclick = async () => {
    if (!state.current || added.has(i)) return;
    const c = list[i]; if (!c) return;
    const btn = $('#fcDont'); btn.disabled = true;
    try {
      await api('POST', `/api/notebooks/${state.current.id}/srs/add`, { cards: [c] });
      added.add(i); updateStatus(); toast('단어장에 추가됨');
      advance();
    } catch (e) { toast('추가 실패: ' + e.message); btn.disabled = false; }
  };
  updateStatus();
  show();
}

// 데이터 표
function renderTable(root, data) {
  const headers = data.headers || [];
  const rows = data.rows || [];
  root.innerHTML = `<div class="table-view">
    ${data.title ? `<h3>${esc(data.title)}</h3>` : ''}
    <table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r) => `<tr>${(Array.isArray(r) ? r : []).map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

function quizCard(q, num) {
  const card = document.createElement('div');
  card.className = 'q-card';
  let inner = `<div class="q-head"><span class="q-num">Q${num}</span>
    ${q.skill ? `<span class="q-skill">${esc(q.skill)}</span>` : ''}</div>`;
  if (q.passage) inner += `<div class="q-passage">${esc(q.passage)}</div>`;
  inner += `<div class="q-prompt">${esc(q.prompt)}</div>`;
  card.innerHTML = inner;

  if (q.type === 'multiple_choice' && Array.isArray(q.choices)) {
    const wrap = document.createElement('div'); wrap.className = 'choices';
    q.choices.forEach((c, idx) => {
      const b = document.createElement('button');
      b.className = 'choice'; b.textContent = c;
      b.onclick = () => {
        if (card.dataset.done) return;
        card.dataset.done = '1';
        const correct = idx === q.answer_index;
        b.classList.add(correct ? 'correct' : 'wrong');
        if (!correct) {
          const cb = wrap.children[q.answer_index]; if (cb) cb.classList.add('correct');
          if (state.current) api('POST', `/api/notebooks/${state.current.id}/wrong`, {
            question: q.prompt, passage: q.passage || '', your: q.choices[idx],
            correct: q.choices[q.answer_index], explanation: q.explanation || '', skill: q.skill || '',
          }).catch(() => {});
        }
        showExplain(card, q);
      };
      wrap.appendChild(b);
    });
    card.appendChild(wrap);
  } else {
    const ta = document.createElement('textarea');
    ta.className = 'sa-answer'; ta.placeholder = '여기에 답을 써보고 모범답안과 비교해봐';
    card.appendChild(ta);
    const rb = document.createElement('button');
    rb.className = 'btn btn-ghost reveal-btn'; rb.textContent = '모범답안 보기';
    rb.onclick = () => { showExplain(card, q, true); rb.style.display = 'none'; };
    card.appendChild(rb);
  }
  return card;
}

function showExplain(card, q, withAnswer) {
  let ex = card.querySelector('.explain');
  if (!ex) { ex = document.createElement('div'); ex.className = 'explain'; card.appendChild(ex); }
  let html = '';
  if (withAnswer && q.answer) html += `<div><span class="lbl">모범답안</span> · ${esc(q.answer)}</div>`;
  if (q.rubric) html += `<div style="margin-top:6px"><span class="lbl">채점 포인트</span> · ${esc(q.rubric)}</div>`;
  if (q.explanation) html += `<div style="margin-top:6px"><span class="lbl">해설</span> · ${esc(q.explanation)}</div>`;
  ex.innerHTML = html || '(해설 없음)';
  ex.classList.add('show');
}

// ---------- 연습 탭 (영어) ----------
const PRACTICE_TOOLS_EN = [
  { kind: 'grammar', icon: '📝', name: '어법 (틀린 것 고르기)', desc: '밑줄 중 어법상 틀린 것', color: '#eef6ff' },
  { kind: 'blank', icon: '🧠', name: '빈칸 추론', desc: '문맥상 알맞은 말 고르기', color: '#f0fdf4' },
  { kind: 'wordctx', icon: '🎯', name: '문맥 어휘', desc: '문맥상 적절/부적절 어휘', color: '#fefce8' },
  { kind: 'theme', icon: '📰', name: '주제·요지·제목', desc: '글의 핵심 파악', color: '#f5f3ff' },
  { kind: 'comprehension', icon: '📖', name: '본문 이해', desc: '내용 일치·세부 정보', color: '#eef2ff' },
  { kind: 'translate', icon: '✍️', name: '영작 첨삭', desc: '한국어 → 영어, AI 첨삭', color: '#fff7ed' },
  { kind: 'order', icon: '🔀', name: '어순 배열', desc: '단어를 순서대로', color: '#f5f3ff' },
  { kind: 'keyword', icon: '🧩', name: '키워드 작문', desc: '단어 몇 개로 문장', color: '#ecfeff' },
  { kind: 'vocab', icon: '🔤', name: '단어 암기', desc: '플래시카드 + SRS', color: '#fef2f2' },
];
const PRACTICE_TOOLS_KO = [
  { kind: 'workquiz', icon: '📖', name: '작품 내용 확인', desc: '작품별 줄거리·인물·내용 점검 퀴즈', color: '#eef2ff' },
  { kind: 'essay', icon: '✍️', name: '서술형 종합', desc: '여러 유형 섞어 실전 대비 + AI 채점', color: '#fff7ed' },
  { kind: 'implied', icon: '🔑', name: '함축적 의미', desc: '시어·구절의 상징/함축 풀이', color: '#eef6ff' },
  { kind: 'device', icon: '🎭', name: '표현법·효과', desc: '표현법 찾고 효과 서술', color: '#f5f3ff' },
  { kind: 'speaker', icon: '🗣️', name: '화자·정서·태도', desc: '정서·태도 + 근거 서술', color: '#ecfeff' },
  { kind: 'flow', icon: '🌊', name: '시상·서사 전개', desc: '전개 방식·구조 분석', color: '#f0fdf4' },
  { kind: 'compare', icon: '⚖️', name: '작품 비교·전통', desc: '두 작품·전통 계승 비교', color: '#fef3f2' },
  { kind: 'classical', icon: '📜', name: '고전 현대어 풀이', desc: '고전 원문 → 현대어 해석', color: '#fefce8' },
  { kind: 'vocab', icon: '🔤', name: '어휘·개념 암기', desc: '플래시카드 + SRS', color: '#fef2f2' },
];
const ALL_PRACTICE = [...PRACTICE_TOOLS_EN, ...PRACTICE_TOOLS_KO];
// quizCard로 렌더하는 연습 종류(객관식/단답): 국어 작품퀴즈 + 영어 내신유형
const QUIZ_PRACTICE_KINDS = new Set(['workquiz', 'grammar', 'blank', 'wordctx', 'theme', 'comprehension']);
function practiceTools() { return state.current.subject === 'english' ? PRACTICE_TOOLS_EN : PRACTICE_TOOLS_KO; }

async function renderPractice() {
  $('#tabBody').innerHTML = `<div id="practiceRoot"></div>`;
  // 저장된 연습 결과 불러오기(스튜디오처럼 보존)
  if (!state.practice) {
    try { state.practice = await api('GET', `/api/notebooks/${state.current.id}/practice`); }
    catch { state.practice = {}; }
  }
  if (state.practiceView) openPractice(state.practiceView);
  else renderPracticeGrid();
}

function renderPracticeGrid() {
  state.practiceView = null;
  const root = $('#practiceRoot');
  root.innerHTML = `<div class="studio-grid"></div>`;
  const grid = root.querySelector('.studio-grid');
  for (const t of practiceTools()) {
    const has = state.practice?.[t.kind];
    const tile = document.createElement('button');
    tile.className = 'studio-tile'; tile.style.background = t.color;
    tile.innerHTML = `<div class="st-icon">${t.icon}</div><div class="st-name">${t.name}</div>
      <div class="st-desc">${has ? '✓ 생성됨 · 보기' : (t.desc || '')}</div>`;
    tile.onclick = () => openPractice(t.kind);
    grid.appendChild(tile);
  }
}

function openPractice(kind) {
  state.practiceView = kind;
  const t = practiceTools().find((x) => x.kind === kind) || ALL_PRACTICE.find((x) => x.kind === kind);
  const isWorkQuiz = kind === 'workquiz';
  const isVocab = kind === 'vocab';
  const defCount = isVocab ? 20 : 8;
  $('#practiceRoot').innerHTML = `
    <div class="studio-head">
      <button class="btn btn-ghost" id="pBack">← 연습</button>
      <h2>${t.icon} ${t.name}</h2><span class="spacer"></span>
      ${isWorkQuiz ? `<select id="pWork"><option value="__all__">전체 작품</option></select>` : ''}
      <label class="head-num">${isVocab ? '단어 수' : '문항 수'}
        <input id="pCount" type="number" min="1" max="60" value="${defCount}" />
      </label>
      <button class="btn btn-primary" id="pGen">${isVocab ? '단어 생성' : '문제 생성'}</button>
      <span id="pStatus" style="color:var(--muted);font-size:13px"></span>
    </div>
    ${renderCustomize(kind)}
    <div id="pBody" style="margin-top:14px"></div>`;
  wireCustomize();
  $('#pBack').onclick = renderPracticeGrid;
  $('#pGen').onclick = () => genPractice(kind);
  if (isWorkQuiz) loadWorksInto('#pWork');
  // 저장된 결과가 있으면 바로 보여줌(보존)
  const saved = state.practice?.[kind]?.data;
  if (saved) { $('#pGen').textContent = isVocab ? '다시 생성' : '다시 생성'; renderPracticeResult(kind, saved); }
}

// 연습 결과를 종류에 맞게 렌더(생성·재로드 공용)
function renderPracticeResult(kind, data) {
  const body = $('#pBody');
  if (!body) return;
  if (kind === 'vocab') return renderFlashcards(body, data);
  if (kind === 'order') return renderOrder(body, firstArray(data));
  if (QUIZ_PRACTICE_KINDS.has(kind)) {
    const qs = (data && Array.isArray(data.questions)) ? data.questions : firstArray(data);
    body.innerHTML = '';
    if (!qs.length) body.innerHTML = `<div class="q-card">문제를 못 만들었어. 학습지에 내용이 충분한지 확인해줘.</div>`;
    else qs.forEach((q, i) => body.appendChild(quizCard(q, i + 1)));
    return;
  }
  renderWriting(body, kind, firstArray(data));
}

// 작품 내용 확인: 노트북의 문학작품 목록을 드롭다운에 채운다
async function loadWorksInto(sel) {
  try {
    const works = await api('GET', `/api/notebooks/${state.current.id}/works`);
    const el = $(sel);
    if (!el) return;
    if (!works.length) {
      $('#pBody').innerHTML = `<div class="q-card">먼저 <b>문학작품이 들어 있는 학습지</b>를 소스에 올리고 분석이 끝나야 작품별 퀴즈를 만들 수 있어. (전체 작품으로도 생성은 돼)</div>`;
      return;
    }
    for (const w of works) {
      const o = document.createElement('option');
      o.value = w.title;
      o.textContent = w.title + (w.author ? ` (${w.author})` : '');
      el.appendChild(o);
    }
  } catch { /* 작품 못 불러와도 전체 작품으로 생성 가능 */ }
}

async function genPractice(kind) {
  const btn = $('#pGen'); btn.disabled = true;
  $('#pStatus').textContent = '생성 중… (10~30초)'; $('#pBody').innerHTML = '';
  try {
    const rawCount = parseInt($('#pCount')?.value, 10);
    const count = Math.min(60, Math.max(1, Number.isFinite(rawCount) ? rawCount : (kind === 'vocab' ? 20 : 8)));
    const options = { count, ...collectCustomOptions(kind) };
    if (kind === 'workquiz') options.work = $('#pWork')?.value || '__all__';
    const { data } = await api('POST', `/api/notebooks/${state.current.id}/practice`, { kind, options });
    $('#pStatus').textContent = '';
    // 결과 보존(서버에도 저장됨)
    state.practice = state.practice || {}; state.practice[kind] = { data };
    btn.textContent = '다시 생성';
    renderPracticeResult(kind, data);
  } catch (e) {
    $('#pStatus').textContent = '';
    $('#pBody').innerHTML = `<div class="q-card" style="color:var(--err)">실패: ${esc(e.message)}</div>`;
  } finally { btn.disabled = false; }
}

// 국어 서술형/고전 풀이, 영작/키워드: 쓰고 AI 채점
const KO_ESSAY_KINDS = ['essay', 'implied', 'device', 'speaker', 'flow', 'compare'];
function renderWriting(root, kind, items) {
  root.innerHTML = '';
  (items || []).forEach((it, i) => {
    const card = document.createElement('div'); card.className = 'q-card';
    let head, ph;
    if (kind === 'keyword') {
      head = `<div class="q-prompt">키워드: <b>${(it.keywords || []).map(esc).join(', ')}</b></div><div class="q-sub">뜻: ${esc(it.ko || '')}</div>`;
      ph = '영어로 써봐';
    } else if (kind === 'classical') {
      head = `<div class="q-prompt" style="font-size:17px;line-height:1.7">${esc(it.original || '')}</div><div class="q-sub">→ 위 고전 구절을 현대어로 풀이</div>`;
      ph = '현대어로 풀이해봐';
    } else if (KO_ESSAY_KINDS.includes(kind)) {
      head = `<div class="q-prompt">${esc(it.question || '')}</div>`;
      ph = '한국어로 서술해봐';
    } else {
      head = `<div class="q-prompt">${esc(it.ko || '')}</div>`;
      ph = '영어로 써봐';
    }
    card.innerHTML = `<div class="q-head"><span class="q-num">${i + 1}</span></div>${head}
      <textarea class="sa-answer" placeholder="${ph}"></textarea>
      <div style="margin-top:8px;display:flex;gap:8px">
        <button class="btn btn-primary btn-grade">채점</button>
        <button class="btn btn-ghost btn-model">모범답안</button>
      </div><div class="explain"></div>`;
    const ta = card.querySelector('textarea');
    card.querySelector('.btn-grade').onclick = async (e) => {
      const ans = ta.value.trim(); if (!ans) return toast('답을 써줘');
      const b = e.target; b.disabled = true; b.textContent = '채점 중…';
      try {
        const r = await api('POST', '/api/grade', { mode: kind, item: it, answer: ans });
        const ex = card.querySelector('.explain'); ex.classList.add('show');
        ex.innerHTML = `<div><b>점수 ${r.score ?? '-'}/100</b></div>
          ${r.corrected ? `<div style="margin-top:4px"><span class="lbl">교정</span> ${esc(r.corrected)}</div>` : ''}
          ${r.feedback ? `<div style="margin-top:4px"><span class="lbl">피드백</span> ${esc(r.feedback)}</div>` : ''}
          ${r.model_answer ? `<div style="margin-top:4px"><span class="lbl">모범답안</span> ${esc(r.model_answer)}</div>` : ''}`;
      } catch (err) { toast('채점 실패: ' + err.message); }
      finally { b.disabled = false; b.textContent = '채점'; }
    };
    card.querySelector('.btn-model').onclick = () => {
      const ex = card.querySelector('.explain'); ex.classList.add('show');
      const extra = (KO_ESSAY_KINDS.includes(kind) || kind === 'classical')
        ? (it.rubric ? `<div style="margin-top:4px"><span class="lbl">채점기준</span> ${esc(it.rubric)}</div>` : '')
        : ((it.points || []).length ? `<div style="margin-top:4px"><span class="lbl">포인트</span> ${it.points.map(esc).join(' · ')}</div>` : '');
      ex.innerHTML = `<div><span class="lbl">모범답안</span> ${esc(it.model_answer || '')}</div>${extra}`;
    };
    root.appendChild(card);
  });
}

// 어순 배열: 단어 칩 클릭해서 문장 만들기
function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function renderOrder(root, items) {
  root.innerHTML = '';
  (items || []).forEach((it, i) => {
    const words = (it.answer || '').trim().split(/\s+/).map((w, idx) => ({ w, idx }));
    const shuffled = shuffle(words);
    const card = document.createElement('div'); card.className = 'q-card';
    card.innerHTML = `<div class="q-head"><span class="q-num">${i + 1}</span></div>
      <div class="q-sub">뜻: ${esc(it.ko || '')}</div>
      <div class="order-answer"></div><div class="order-bank"></div>
      <div style="margin-top:8px;display:flex;gap:8px">
        <button class="btn btn-primary btn-check">확인</button>
        <button class="btn btn-ghost btn-reset">초기화</button></div>
      <div class="explain"></div>`;
    const bank = card.querySelector('.order-bank'), built = card.querySelector('.order-answer');
    const chosen = [];
    const draw = () => {
      bank.innerHTML = ''; built.innerHTML = '';
      shuffled.forEach((tok) => {
        if (chosen.includes(tok)) return;
        const c = document.createElement('button'); c.className = 'word-chip'; c.textContent = tok.w;
        c.onclick = () => { chosen.push(tok); draw(); }; bank.appendChild(c);
      });
      chosen.forEach((tok, ci) => {
        const c = document.createElement('button'); c.className = 'word-chip chosen'; c.textContent = tok.w;
        c.onclick = () => { chosen.splice(ci, 1); draw(); }; built.appendChild(c);
      });
    };
    draw();
    const norm = (s) => s.replace(/[.,!?;:'"]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
    card.querySelector('.btn-check').onclick = () => {
      const made = chosen.map((t) => t.w).join(' ');
      const ok = norm(made) === norm(it.answer || '');
      const ex = card.querySelector('.explain'); ex.classList.add('show');
      ex.innerHTML = ok ? `<div style="color:var(--ok);font-weight:700">정답! ✓</div>`
        : `<div style="color:var(--err);font-weight:700">아직 아냐</div><div style="margin-top:4px"><span class="lbl">정답</span> ${esc(it.answer || '')}</div>`;
    };
    card.querySelector('.btn-reset').onclick = () => { chosen.length = 0; draw(); card.querySelector('.explain').classList.remove('show'); };
    root.appendChild(card);
  });
}

// ---------- 복습 탭 (오답노트 + SRS) ----------
function renderReview() {
  $('#tabBody').innerHTML = `
    <div class="review-sec">
      <h2 class="review-h">📚 단어·개념 암기 (SRS 간격 반복)</h2>
      <div id="srsBox" style="color:var(--muted)">불러오는 중…</div>
    </div>
    <div class="review-sec" style="margin-top:26px">
      <h2 class="review-h">❌ 오답노트</h2>
      <div id="wrongBox" style="color:var(--muted)">불러오는 중…</div>
    </div>`;
  loadSrsBox();
  loadWrongBox();
}

async function loadSrsBox() {
  const box = $('#srsBox'); if (!box) return;
  const s = await api('GET', `/api/notebooks/${state.current.id}/srs`).catch(() => ({ total: 0, due: 0 }));
  box.innerHTML = `<div>전체 ${s.total}개 · 오늘 복습할 카드 <b style="color:var(--brand)">${s.due}</b>개</div>
    <button class="btn btn-primary" id="srsStart" style="margin-top:10px" ${s.due ? '' : 'disabled'}>복습 시작</button>
    <div id="srsReview" style="margin-top:14px"></div>`;
  const sb = $('#srsStart'); if (sb) sb.onclick = startSrsReview;
}

async function startSrsReview() {
  const due = await api('GET', `/api/notebooks/${state.current.id}/srs/due`);
  const area = $('#srsReview');
  let idx = 0;
  const show = () => {
    if (idx >= due.length) { area.innerHTML = `<div style="color:var(--ok);font-weight:700">복습 완료! 🎉</div>`; loadSrsBox(); return; }
    const c = due[idx];
    area.innerHTML = `<div class="fc-card" id="srsCard"><div class="fc-inner">
        <div class="fc-face fc-front"></div><div class="fc-face fc-back"></div></div></div>
      <div class="fc-controls">
        <button class="btn btn-ghost" id="srsAgain">다시(몰라)</button>
        <span>${idx + 1} / ${due.length}</span>
        <button class="btn btn-primary" id="srsGood">알아 ✓</button>
      </div><div class="fc-hint">카드를 눌러 뒤집기</div>`;
    const card = $('#srsCard');
    card.querySelector('.fc-front').textContent = c.front || '';
    card.querySelector('.fc-back').innerHTML = `${esc(c.back || '')}${c.hint ? `<div class="fc-tip">${esc(c.hint)}</div>` : ''}`;
    card.onclick = () => card.classList.toggle('flipped');
    const review = async (result) => { await api('POST', `/api/srs/${c.id}/review`, { result }).catch(() => {}); idx++; show(); };
    $('#srsGood').onclick = () => review('good');
    $('#srsAgain').onclick = () => review('again');
  };
  show();
}

async function loadWrongBox() {
  const box = $('#wrongBox'); if (!box) return;
  const list = await api('GET', `/api/notebooks/${state.current.id}/wrong`).catch(() => []);
  if (!list.length) { box.innerHTML = '<div style="color:var(--muted)">아직 오답이 없어. 스튜디오 퀴즈에서 틀리면 여기에 모여.</div>'; return; }
  box.innerHTML = '';
  for (const w of list) {
    const card = document.createElement('div'); card.className = 'q-card';
    card.innerHTML = `<div class="q-head">${w.skill ? `<span class="q-skill">${esc(w.skill)}</span>` : ''}
        <span style="flex:1"></span><button class="btn btn-ghost btn-del">✕</button></div>
      <div class="q-prompt">${esc(w.question)}</div>
      ${w.passage ? `<div class="q-passage">${esc(w.passage)}</div>` : ''}
      <div style="margin-top:6px;color:var(--err)">내 답: ${esc(w.your)}</div>
      <div style="color:var(--ok)">정답: ${esc(w.correct)}</div>
      ${w.explanation ? `<div class="explain show" style="margin-top:8px">${esc(w.explanation)}</div>` : ''}`;
    card.querySelector('.btn-del').onclick = async () => { await api('DELETE', `/api/wrong/${w.id}`); loadWrongBox(); };
    box.appendChild(card);
  }
}

// ---------- 새 노트북 모달 ----------
function setupNewNbModal() {
  const modal = $('#newNbModal');
  let subject = 'korean';
  $('#newNotebookBtn').onclick = () => { $('#nbTitle').value = ''; modal.hidden = false; $('#nbTitle').focus(); };
  $$('#nbSubject button').forEach((b) => b.onclick = () => {
    subject = b.dataset.v; $$('#nbSubject button').forEach((x) => x.classList.toggle('active', x === b));
  });
  $('#createNbBtn').onclick = async () => {
    const title = $('#nbTitle').value.trim();
    if (!title) return toast('제목을 입력해줘');
    const nb = await api('POST', '/api/notebooks', { title, subject });
    modal.hidden = true;
    await loadNotebooks();
    selectNotebook(nb.id);
  };
  modal.querySelectorAll('[data-close]').forEach((b) => b.onclick = () => (modal.hidden = true));
}

// ---------- 설정 모달 ----------
function setupSettingsModal() {
  const modal = $('#settingsModal');
  let provider = 'anthropic';
  const showPanel = (p) => {
    provider = p;
    $$('#provSeg button').forEach((b) => b.classList.toggle('active', b.dataset.v === p));
    $$('.prov-panel').forEach((el) => (el.hidden = el.dataset.prov !== p));
    if (p === 'ollama') loadOllamaModels();
  };
  $$('#provSeg button').forEach((b) => (b.onclick = () => showPanel(b.dataset.v)));

  // Ollama 설치된 모델 불러오기 → 드롭다운
  const loadOllamaModels = async () => {
    const sel = $('#ollamaModelSelect'); const st = $('#ollamaState');
    if (!sel) return;
    const url = $('[data-f="ollama.url"]')?.value?.trim() || '';
    sel.innerHTML = '<option value="">불러오는 중…</option>';
    if (st) { st.textContent = ''; st.style.color = 'var(--muted)'; }
    try {
      const r = await api('GET', `/api/ollama/models${url ? `?url=${encodeURIComponent(url)}` : ''}`);
      const models = r.models || [];
      const cur = $('[data-f="ollama.model"]')?.value?.trim();
      if (!models.length) {
        sel.innerHTML = '<option value="">설치된 모델 없음 (ollama pull 필요)</option>';
        if (st) { st.textContent = '연결됨 · 모델 0개'; }
        return;
      }
      sel.innerHTML = '<option value="">— 설치된 모델 선택 —</option>' + models.map((m) => `<option value="${esc(m)}" ${m === cur ? 'selected' : ''}>${esc(m)}</option>`).join('');
      if (st) { st.textContent = `✓ ${models.length}개 연결됨`; st.style.color = 'var(--ok)'; }
      if (!cur && models[0]) $('[data-f="ollama.model"]').value = models[0];
      else if (cur && !models.includes(cur) && st) { st.textContent = `⚠ '${cur}' 미설치 — 아래서 선택`; st.style.color = 'var(--err)'; }
    } catch (e) {
      sel.innerHTML = '<option value="">연결 실패</option>';
      if (st) { st.textContent = '✗ Ollama 연결 안됨 (ollama serve 실행?)'; st.style.color = 'var(--err)'; }
    }
  };
  const ollSel = $('#ollamaModelSelect');
  if (ollSel) ollSel.onchange = () => { const v = ollSel.value; if (v) $('[data-f="ollama.model"]').value = v; };
  const ollRefresh = $('#ollamaRefresh');
  if (ollRefresh) ollRefresh.onclick = loadOllamaModels;

  // 👁 키 보기/숨기기 토글
  $$('.key-eye').forEach((btn) => (btn.onclick = () => {
    const inp = btn.parentElement.querySelector('input');
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    btn.classList.toggle('on', show);
  }));

  $('#settingsBtn').onclick = async () => {
    const s = await api('GET', '/api/settings');
    const set = (f, v) => { const el = $(`[data-f="${f}"]`); if (el) el.value = v ?? ''; };
    set('anthropic.model', s.anthropic.model); set('openai.model', s.openai.model);
    set('ollama.url', s.ollama.url); set('ollama.model', s.ollama.model);
    set('transcription.model', s.transcription?.model);
    // 저장된 키를 그대로 채워 보여준다(로컬 전용 앱) → 매번 다시 안 넣어도 됨
    set('anthropic.key', s.anthropic?.key); set('openai.key', s.openai?.key);
    $$('.keystate').forEach((el) => (el.textContent = s[el.dataset.key]?.hasKey ? '✓ 저장됨 — 다시 안 넣어도 돼요' : ''));
    $('#testResult').textContent = '';
    showPanel(s.provider);
    modal.hidden = false;
  };
  modal.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => (modal.hidden = true)));

  const collect = () => {
    const g = (f) => $(`[data-f="${f}"]`)?.value?.trim() ?? '';
    return {
      provider,
      anthropic: { model: g('anthropic.model'), key: g('anthropic.key') },
      openai: { model: g('openai.model'), key: g('openai.key') },
      ollama: { url: g('ollama.url'), model: g('ollama.model') },
      transcription: { model: g('transcription.model') || 'Xenova/whisper-base' },
    };
  };

  $('#saveSettingsBtn').onclick = async () => {
    await api('POST', '/api/settings', collect());
    modal.hidden = true; toast('설정 저장됨'); refreshProviderPill();
  };
  $('#testAiBtn').onclick = async () => {
    const r = $('#testResult'); r.textContent = '테스트 중…'; r.style.color = 'var(--muted)';
    try { await api('POST', '/api/settings', collect()); const out = await api('POST', '/api/test-ai');
      r.textContent = '✓ ' + (out.reply || '성공'); r.style.color = 'var(--ok)';
    } catch (e) { r.textContent = '✗ ' + e.message; r.style.color = 'var(--err)'; }
    refreshProviderPill();
  };
}

// ---------- 시작 ----------
(async function init() {
  setupNewNbModal();
  setupSettingsModal();
  await refreshProviderPill();
  await loadNotebooks();
})();
