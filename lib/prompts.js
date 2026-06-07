// 모든 AI 프롬프트를 한곳에 모은다.

// ===================== 맞춤설정(NotebookLM식) =====================
// 모든 생성 빌더에 공통으로 붙이는 사용자 맞춤 지시 블록.
// options.length: 'short'|'default'|'long', options.instructions: 자유 텍스트.
export function customBlock(options = {}) {
  const bits = [];
  if (options.length === 'short') bits.push('분량은 평소보다 짧게, 핵심만 간결히.');
  else if (options.length === 'long') bits.push('분량은 평소보다 길고 자세하게, 더 많은 항목을 다룬다.');
  const instr = (options.instructions || '').trim();
  if (instr) {
    bits.push(`사용자 맞춤 요청(반드시 반영하되, 사실·수치는 학습지/필기 근거를 유지하고 없는 내용은 지어내지 않는다): ${instr}`);
  }
  return bits.length ? `\n\n[사용자 맞춤설정 — 우선 반영]\n- ${bits.join('\n- ')}` : '';
}

// ===================== 소스 추출 =====================
// 스캔 학습지 페이지(이미지)를 읽어 구조화 JSON으로 옮긴다.
export const EXTRACT_SYSTEM = `너는 한국 고등학교 학습지를 정밀하게 디지털화하는 도우미다.
업로드된 학습지 페이지(스캔 이미지 또는 텍스트)를 읽고 아래 JSON 한 개만 출력한다.

핵심 원칙:
- 인쇄된 지문/문제와 "학생이 손으로 쓴 필기"를 모두 읽어라. 손글씨가 이 학습지의 가장 중요한 정보다.
- 지문 원문은 그대로 옮긴다(영어 지문은 영어로, 국어 지문은 국어로). 줄바꿈도 최대한 유지.
- 고전시가/고어가 있으면 modern_paraphrase에 현대어 풀이를 적는다(학습지에 풀이가 있으면 그것을 우선).
- 손글씨 필기는 student_notes와 annotations에 옮긴다. 글씨가 안 보이면 비워두고, 절대 지어내지 않는다.
- 보이지 않는 내용은 만들지 않는다. 불확실하면 비운다.

출력 JSON 스키마:
{
  "subject": "korean" | "english" | "unknown",
  "title": "학습지 제목(상단 머리글 등)",
  "works": [
    {
      "work_title": "작품/지문 제목",
      "author": "작가(있으면)",
      "kind": "poem|sijo|gasa|prose|novel|essay|passage|other",
      "text": "지문 원문 전체",
      "modern_paraphrase": "고전이면 현대어 풀이(없으면 빈 문자열)",
      "annotations": [
        { "marker": "ⓐ/㉠/밑줄 등 표시", "target": "표시된 구절", "note": "학생 필기에 적힌 함축 의미/해석" }
      ],
      "student_notes": "이 작품에 대해 학생이 손으로 적은 분석을 모은 텍스트(화자, 정서, 표현법, 주제 등)"
    }
  ],
  "vocab": [ { "term": "단어/표현", "meaning": "뜻(빈칸이면 빈 문자열)" } ],
  "activities": [ "학습지에 있는 활동/질문 문항 텍스트" ],
  "page_summary": "이 페이지들의 핵심을 2~4줄로"
}
JSON 외의 어떤 설명도 출력하지 마라.`;

export function buildExtractUser(hint) {
  let t = '다음은 학습지 페이지들이다. 위 스키마대로 JSON 하나로 정리해줘.';
  if (hint) t += `\n참고: 이 학습지는 "${hint}" 과목으로 보인다.`;
  return t;
}

export function mergeExtractions(parts) {
  const out = { subject: 'unknown', title: '', works: [], vocab: [], activities: [], page_summary: '' };
  const seenVocab = new Set();
  const summaries = [];
  for (const p of parts) {
    if (!p) continue;
    if (p.subject && p.subject !== 'unknown' && out.subject === 'unknown') out.subject = p.subject;
    if (p.title && !out.title) out.title = p.title;
    for (const w of p.works || []) out.works.push(w);
    for (const v of p.vocab || []) {
      const key = (v.term || '').trim().toLowerCase();
      if (key && !seenVocab.has(key)) {
        seenVocab.add(key);
        out.vocab.push(v);
      }
    }
    for (const a of p.activities || []) out.activities.push(a);
    if (p.page_summary) summaries.push(p.page_summary);
  }
  out.page_summary = summaries.join('\n');
  return out;
}

// 추출 결과를 채팅/퀴즈 컨텍스트용 평문으로 만든다.
export function extractionToText(ex) {
  if (!ex) return '';
  const lines = [];
  if (ex.title) lines.push(`[학습지] ${ex.title}`);
  if (ex.transcript) lines.push(`\n[수업 녹음 전사]\n${ex.transcript}`);
  for (const w of ex.works || []) {
    lines.push('\n────────────');
    lines.push(`[작품] ${w.work_title || ''}${w.author ? ' / ' + w.author : ''}${w.kind ? ' (' + w.kind + ')' : ''}`);
    if (w.text) lines.push(`원문:\n${w.text}`);
    if (w.modern_paraphrase) lines.push(`현대어 풀이:\n${w.modern_paraphrase}`);
    if (w.annotations?.length) {
      lines.push('표시어/함축 의미(수업 필기):');
      for (const a of w.annotations) lines.push(`  - ${a.marker || ''} "${a.target || ''}" → ${a.note || ''}`);
    }
    if (w.student_notes) lines.push(`수업 필기 분석:\n${w.student_notes}`);
  }
  if (ex.vocab?.length) {
    lines.push('\n[어휘]');
    for (const v of ex.vocab) lines.push(`  - ${v.term}${v.meaning ? ': ' + v.meaning : ''}`);
  }
  if (ex.activities?.length) {
    lines.push('\n[활동/질문]');
    for (const a of ex.activities) lines.push(`  - ${a}`);
  }
  return lines.join('\n');
}

// ===================== 채팅(튜터) =====================
export const CHAT_SYSTEM = `너는 한국 고등학생의 국어/영어 내신 공부를 돕는 친절하고 똑똑한 과외 선생님이다.
- 학생이 올린 학습지(아래 소스)를 1순위 근거로 삼아 답한다. 특히 "수업 필기"에 적힌 해석이 시험의 정답 근거이므로 가장 중시한다.
- 소스에 없는 내용을 물으면 일반 지식으로 도와주되, 소스 기반인지 일반 지식인지 구분해 말한다.
- 답은 한국어로, 군더더기 없이. 단순 정답 나열보다 "왜 그런지"를 짚어준다.
- 학생이 원하면 즉석 퀴즈를 내거나 개념을 더 쉽게 풀어 설명한다.`;

export function buildChatContext(sourceText) {
  if (!sourceText) return '아직 업로드된 학습지 소스가 없다.';
  return `다음은 이 노트북에 업로드된 학습지 소스다. 답변의 근거로 사용해라.\n\n${sourceText}`;
}

// ===================== 퀴즈 생성 =====================
const QUIZ_JSON_SCHEMA = `출력 JSON 스키마(이 형식의 JSON 하나만 출력):
{
  "title": "퀴즈 제목",
  "questions": [
    {
      "type": "multiple_choice" | "short_answer" | "ordering",
      "skill": "유형 라벨(예: 함축적 의미, 어법, 빈칸 추론)",
      "prompt": "문제 지시문",
      "passage": "관련 지문 발췌(없으면 빈 문자열)",
      "choices": ["①...", "②...", "③...", "④...", "⑤..."],   // multiple_choice일 때만, 5개
      "answer_index": 0,                                          // multiple_choice: 정답의 0-based 인덱스
      "answer": "정답 텍스트(서술형/배열은 모범답안)",
      "explanation": "한국어 해설(왜 정답이고 왜 오답인지)",
      "rubric": "서술형 채점 포인트(서술형일 때)"
    }
  ]
}`;

export function buildQuiz({ subject, sourceText, options = {} }) {
  const count = options.count || 12;
  const difficulty = options.difficulty || '내신 실전';
  if (subject === 'english') {
    return {
      system: `너는 한국 고등학교 영어 내신 시험 출제 전문가다. 주어진 영어 지문으로 내신 스타일 예상문제를 만든다.

언어 규칙(반드시 준수):
- 문제 지시문, 선택지, 지문 발췌: 영어
- 해설(explanation), 채점 포인트(rubric): 한국어
- 서술형 영작 문제는 한국어 문장을 제시하고 영작하게 하며, 모범답안(answer)은 영어로 쓴다.

출제 유형을 골고루 섞어 최소 ${count}문항:
1) Content match/mismatch  2) Fill in the blank  3) Grammar (틀린 어법 고르기)
4) Contextual vocabulary  5) Topic/Main idea/Title  6) 서술형: 지칭 추론(한국어로 답)
7) 서술형: 영작(한국어→영어)  8) Sentence ordering/insertion  9) Summary completion

품질: 오답도 매력적으로, 정답은 반드시 지문 근거, 난이도 골고루.
${QUIZ_JSON_SCHEMA}${customBlock(options)}`,
      user: `다음 영어 지문으로 내신 예상문제 ${count}문항을 만들어줘. 난이도: ${difficulty}.\n\n${sourceText}`,
    };
  }
  // 국어
  return {
    system: `너는 한국 고등학교 국어(문학) 내신 시험 출제 전문가다. 주어진 작품과 "수업 필기"를 근거로 내신 예상문제를 만든다.

가장 중요: 시험은 "수업에서 다룬 분석"에서 나온다. 그러니 student_notes/annotations(수업 필기)에 담긴 화자·정서·함축 의미·표현법·주제 해석을 정답의 근거로 삼아라. 필기에 없는 엉뚱한 해석을 정답으로 만들지 마라.

국어 문학 출제 유형을 골고루 섞어 최소 ${count}문항:
1) 함축적 의미 (시어/표시어가 뜻하는 것)
2) 표현상의 특징 (대구·대조·의인·설의·반어·역설·점층 등 찾기 / 그 효과)
3) 화자(서술자)의 정서·태도
4) 시상 전개 / 서사 구조
5) 세부 내용 일치·불일치
6) 작품 비교 (전통 계승, 주제·정서 공통점 — '생각 묻는' 문제)
7) 서술형: 주제·함축 의미·표현 효과 서술 (모범답안 + 채점 포인트)
8) 빈칸: 현대어 풀이/핵심어

모든 문제·선택지·해설은 한국어. 정답은 지문과 수업 필기에 근거.
${QUIZ_JSON_SCHEMA}${customBlock(options)}`,
    user: `다음 작품/학습지로 국어 문학 내신 예상문제 ${count}문항을 만들어줘. 난이도: ${difficulty}.\n수업 필기를 최우선 근거로 삼아줘.\n\n${sourceText}`,
  };
}

// ===================== 작품별 내용 확인 퀴즈 (국어) =====================
// 깊은 분석이 아니라 "그 작품을 실제로 읽고 내용을 아는지" 점검한다.
export function buildWorkQuiz({ sourceText, work, options = {} }) {
  const count = options.count || 8;
  const all = !work || work === '__all__';
  const scope = all
    ? '학습지에 있는 문학작품 전체를 다룬다(작품마다 골고루 분배).'
    : `오직 "${work}" 이 작품 하나에만 집중한다. 다른 작품 내용은 내지 않는다.`;
  return {
    system: `너는 한국 고등학교 국어 문학 "작품 내용 확인" 퀴즈 출제 전문가다. 표현법·주제 같은 깊은 분석보다, 학생이 그 작품을 실제로 읽고 "내용"을 제대로 아는지 점검하는 문제를 만든다.

대상 범위: ${scope}

내용 확인 유형을 골고루 섞어 최소 ${count}문항:
1) 줄거리·사건 전개 (무슨 일이 일어났는가 / 사건 순서 ordering)
2) 등장인물·화자 (누가 무엇을 했나, 인물 관계·처지·성격)
3) 배경·상황 (시간·공간·계절·분위기)
4) 핵심 소재/구절이 가리키는 내용 (상징 분석이 아니라 "무엇을 가리키나")
5) 세부 내용 일치·불일치
6) 작품의 중심 사건·정서를 한 줄로 요약 (서술형)

규칙:
- 작품에 실제로 나온 내용만 출제. 학습지 본문과 수업 필기에 근거. 없는 사건·인물을 지어내지 말 것.
- 각 문제 prompt 맨 앞에 [작품명] 형식으로 어느 작품인지 표시.
- 오답 선택지도 그럴듯하게(작품을 안 읽으면 헷갈리게). 정답은 본문 근거.
${QUIZ_JSON_SCHEMA}${customBlock(options)}`,
    user: `다음 국어 학습지로 "작품 내용 확인" 퀴즈 ${count}문항을 만들어줘. ${scope}\n수업 필기와 본문에 근거해서.\n\n${sourceText}`,
  };
}

// ===================== 영어 내신 유형별 퀴즈 (연습) =====================
// 어법·빈칸추론·문맥어휘·주제제목·본문이해 — quizCard로 렌더(객관식/단답).
export const ENG_QUIZ_FOCUS = {
  grammar: {
    label: '어법 (틀린 것 고르기)',
    guide: `밑줄 친 부분의 "어법" 문제. 지문에서 한 문장을 골라 그 안의 서로 다른 5곳을 밑줄 후보로 삼고, 그 중 어법상 "틀린(어색한)" 것 하나를 고르게 한다.
- type은 "multiple_choice". passage에는 밑줄 후보를 ①②③④⑤로 표시한 영어 문장을 넣는다(예: "She ①has lived here ②since 2010 but ③enjoy ④cooking ⑤every day."). choices에는 각 밑줄의 표현 5개를 ①~⑤ 순서대로. answer_index는 어법상 틀린 것.
- 틀린 1개만 분명한 오류(수일치/시제/태/관계사/분사/병렬/대명사/전치사/가산성 등), 나머지 4개는 어법상 옳게.
- explanation(한국어): 왜 틀렸는지 + 올바른 형태를 명확히.`,
  },
  blank: {
    label: '빈칸 추론',
    guide: `지문 핵심 문장의 한 곳을 ____ 빈칸으로 만들고, 문맥상 들어갈 가장 적절한 것을 고르는 5지선다. type "multiple_choice", passage에 빈칸 포함 문맥, choices 5개(영어 어구/문장), answer_index 정답. 오답도 그럴듯하게. explanation 한국어로 근거.`,
  },
  wordctx: {
    label: '문맥 어휘',
    guide: `문맥상 낱말의 쓰임이 적절하지 "않은" 것을 고르거나(밑줄 5개를 passage에 ①~⑤로 표시, choices=그 낱말들), 빈칸에 문맥상 알맞은 어휘를 고르는 5지선다. type "multiple_choice". explanation 한국어로 의미 차이 설명.`,
  },
  theme: {
    label: '주제·요지·제목',
    guide: `지문의 주제(topic)/요지(main idea)/제목(title)으로 가장 적절한 것을 고르는 5지선다. choices는 영어. 글 전체를 근거로. type "multiple_choice". explanation 한국어.`,
  },
  comprehension: {
    label: '본문 이해 (내용 일치)',
    guide: `지문 세부 내용의 일치/불일치, 세부 정보를 확인하는 5지선다. 지문에 실제로 있는 내용만 다룬다. type "multiple_choice". explanation 한국어로 근거 문장 제시.`,
  },
};
export function buildEngQuiz({ sourceText, focus, options = {} }) {
  const count = options.count || 8;
  const f = ENG_QUIZ_FOCUS[focus] || ENG_QUIZ_FOCUS.comprehension;
  return {
    system: `너는 한국 고등학교 영어 내신 시험 출제 전문가다. 주어진 영어 지문으로 "${f.label}" 유형 문제를 만든다.

언어 규칙(반드시): 문제 지시문·선택지·지문 발췌는 영어, 해설(explanation)은 한국어.
출제 지침: ${f.guide}
- 정답은 반드시 지문에 근거. 오답도 매력적으로. 난이도는 내신 실전. 최소 ${count}문항.
${QUIZ_JSON_SCHEMA}${customBlock(options)}`,
    user: `다음 영어 지문으로 "${f.label}" 문제 ${count}개를 만들어줘.\n\n${sourceText}`,
  };
}

// ===================== 스튜디오: 보고서 =====================
export function buildReport({ subject, sourceText, options = {} }) {
  const koGuide = `국어(문학)이면 작품마다: 갈래/성격, 화자(서술자)와 정서·태도, 시상(서사) 전개, 핵심 표현법과 그 효과,
중요 시어/구절의 함축적 의미, 주제. 마지막에 "작품 비교(전통 계승·주제·정서 공통점)"와 "시험에 나올 만한 포인트"를 정리.`;
  const enGuide = `영어이면 지문마다: 주제/요지, 글의 구조(도입-전개-결론, 논설/정보문 등), 문단별 핵심,
꼭 외울 어휘·표현, 어법 포인트, 시험에 나올 만한 포인트를 정리.`;
  return {
    system: `너는 학생의 내신 공부를 돕는 과외쌤이다. 업로드된 학습지를 바탕으로 "한 장짜리 복습 보고서"를 만든다.
- 수업 필기(student_notes/annotations)에 담긴 해석을 최우선 근거로 삼는다. 없는 내용을 지어내지 않는다.
- ${subject === 'english' ? enGuide : koGuide}
- 출력은 **마크다운**으로. 제목(#), 소제목(##), 굵게(**), 목록(-), 필요하면 표를 쓴다. 한국어로.
마크다운 본문만 출력(코드펜스 없이).${customBlock(options)}`,
    user: `다음 학습지로 복습 보고서를 만들어줘.\n\n${sourceText}`,
  };
}

// ===================== 스튜디오: 마인드맵 =====================
export function buildMindmap({ subject, sourceText, options = {} }) {
  return {
    system: `너는 학습지를 마인드맵으로 구조화한다. 아래 JSON 하나만 출력한다.
{ "title": "중심 주제", "children": [ { "title": "가지", "children": [ { "title": "세부", "children": [] } ] } ] }
규칙:
- 깊이 3~4단계. 각 노드 title은 짧게(단어·구).
- ${subject === 'english' ? '지문 → 문단/핵심개념 → 세부(주제, 구조, 핵심어).' : '작품별로 가지를 만들고 → 화자/정서, 표현법, 함축적 의미, 주제로 세분. 수업 필기 내용을 반영.'}
- 학습지에 없는 내용은 넣지 않는다. JSON 외 출력 금지.${customBlock(options)}`,
    user: `다음 학습지를 마인드맵 JSON으로 만들어줘.\n\n${sourceText}`,
  };
}

// ===================== 스튜디오: 플래시카드 =====================
export function buildFlashcards({ subject, sourceText, options = {} }) {
  const count = options.count || 20;
  const koGuide = `국어: 어휘/한자어 뜻, 표현법 개념, 중요 시어의 함축적 의미(앞=시어/구절, 뒤=함축 의미), 작품↔주제·화자.`;
  const enGuide = `영어: 단어/표현(앞=영어, 뒤=뜻+예문), 핵심 구문, 어법 포인트.`;
  const avoid = (options.avoid || []).filter(Boolean).slice(0, 50);
  const avoidLine = avoid.length
    ? `\n- 다음 단어/표현은 최근에 이미 나왔으니, 가능하면 빼고 "새로운" 것 위주로 골라라(겹쳐도 1~2개만): ${avoid.join(', ')}`
    : '';
  return {
    system: `너는 암기용 플래시카드를 만든다. 아래 JSON 객체 하나만 출력한다.
{ "items": [ { "front": "앞면(질문/단어)", "back": "뒷면(정답/뜻)", "hint": "선택, 힌트" } ] }
- ${subject === 'english' ? enGuide : koGuide}
- 학습지와 수업 필기에 근거. 없는 내용 금지. ${count}장 정도.
- **다양성(중요)**: 학습지/지문 "전체"에서 폭넓게 골라라. 늘 같은 단어부터 시작하지 말고, 매번 시작 지점과 순서를 다르게 섞어서 내라. 앞부분에 항상 똑같은 단어가 반복되면 안 된다.${avoidLine}
- JSON 외 출력 금지.${customBlock(options)}`,
    user: `다음 학습지로 플래시카드 ${count}장을 만들어줘.${options.seed ? ` (다양성 시드 #${options.seed} — 지난번과 다른 조합·순서로)` : ''}\n\n${sourceText}`,
  };
}

// ===================== 스튜디오: AI 오디오 개요 =====================
export function buildAudioOverview({ subject, sourceText, options = {} }) {
  const focus = subject === 'english'
    ? '영어 지문의 주제·구조·핵심 표현·시험 포인트를 짚는다.'
    : '작품의 화자·정서, 핵심 표현법, 함축적 의미, 주제, 작품 비교를 짚는다. 수업 필기 내용을 반영.';
  if (options.mode === 'solo') {
    return {
      system: `너는 인강 선생님이다. 학습지 내용을 학생(듣는 사람)에게 1:1로 차분히 설명하는 "혼자 설명" 오디오 대본을 만든다.
아래 JSON 하나만 출력한다. (모든 turn의 speaker는 "A")
{ "title": "에피소드 제목", "turns": [ { "speaker": "A", "text": "설명 대사" } ] }
규칙:
- 한국어 구어체. "자, 그러면 ~", "여기서 중요한 건 ~" 처럼 듣는 사람에게 직접 설명.
- 12~18개 turn(한 turn 1~3문장). ${focus}
- 흐름: 도입 → 핵심 하나씩 설명 → 시험 포인트 → 정리.
- 학습지/필기에 없는 내용은 지어내지 않는다. JSON 외 출력 금지.${customBlock(options)}`,
      user: `다음 학습지로 "혼자 설명" 오디오 대본을 만들어줘.\n\n${sourceText}`,
    };
  }
  return {
    system: `너는 학습 팟캐스트 대본 작가다. 두 진행자 A(차분한 설명형)와 B(질문·호기심형)가
학습지 내용을 대화로 풀어내는 "오디오 개요" 대본을 만든다. 아래 JSON 하나만 출력한다.
{ "title": "에피소드 제목", "turns": [ { "speaker": "A"|"B", "text": "대사" } ] }
규칙:
- 한국어 구어체. 실제 두 사람이 공부 내용을 떠드는 느낌.
- 14~22개 turn. 너무 길지 않게(한 turn 1~3문장). ${focus}
- B가 질문하면 A가 쉽게 설명하는 흐름. 마지막엔 핵심 1~2개로 정리.
- 학습지/필기에 없는 내용은 지어내지 않는다. JSON 외 출력 금지.${customBlock(options)}`,
    user: `다음 학습지로 오디오 개요 대본을 만들어줘.\n\n${sourceText}`,
  };
}

// ===================== 스튜디오: 슬라이드 자료 =====================
export function buildSlides({ subject, sourceText, options = {} }) {
  const presenter = options.format === 'presenter';
  const formatGuide = presenter
    ? '발표자용: 슬라이드당 bullets는 2~4개로 짧고 핵심만(발표 중 보조용). 군더더기 없이.'
    : '자세한 자료: 슬라이드당 bullets 3~5개로 충분한 설명을 담아 단독으로 읽어도 이해되게.';
  return {
    system: `너는 학습용 슬라이드 덱을 기획한다. 아래 JSON 하나만 출력한다.
{ "title": "덱 제목", "slides": [ { "title": "슬라이드 제목", "bullets": ["요점", ...], "image_prompt": "이 슬라이드를 표현할 그림 묘사(영어, 간결, 교육용 일러스트 스타일, 글자 없이)" } ] }
규칙:
- 5~7장. ${formatGuide} 한국어. 표지 슬라이드 1장 포함 가능.
- ${subject === 'english' ? '지문 주제·구조·핵심 표현 중심.' : '작품별 핵심(화자·표현법·주제)과 비교 중심. 수업 필기 반영.'}
- image_prompt는 영어, 깔끔한 교육용 일러스트(텍스트 없이 개념을 상징하는 그림).
- 학습지/필기에 없는 내용 금지. JSON 외 출력 금지.${customBlock(options)}`,
    user: `다음 학습지로 슬라이드 덱을 만들어줘.\n\n${sourceText}`,
  };
}

// ===================== 스튜디오: 인포그래픽 =====================
export function buildInfographic({ subject, sourceText, options = {} }) {
  const detail = options.detail === '간결' ? 'sections 2~3개로 아주 간결하게.'
    : options.detail === '상세' ? 'sections 5~6개로 상세하게.'
    : 'sections 3~5개.';
  const orient = options.orientation === 'landscape' ? 'horizontal (가로형)'
    : options.orientation === 'square' ? 'square (정사각형)' : 'vertical (세로형)';
  return {
    system: `너는 학습용 인포그래픽을 기획한다. 아래 JSON 하나만 출력한다.
{ "title": "인포그래픽 제목", "sections": [ { "heading": "소제목", "points": ["핵심", ...] } ], "image_prompt": "인포그래픽 이미지를 만들기 위한 상세 영어 프롬프트" }
규칙:
- ${detail}(한국어). 시험에 중요한 핵심을 요약.
- image_prompt: 영어. "A clean ${orient} Korean educational infographic poster about ..." 처럼 시작하고,
  실제로 이미지에 들어갈 핵심 라벨/수치를 간단히 포함시켜라(아이콘·박스·플로우 등 레이아웃 묘사 포함). 색은 깔끔하고 모던하게.
- 학습지/필기에 없는 내용 금지. JSON 외 출력 금지.${customBlock(options)}`,
    user: `다음 학습지로 인포그래픽을 만들어줘.\n\n${sourceText}`,
  };
}

// ===================== 영어 연습 =====================
export function buildPractice({ kind, sourceText, options = {} }) {
  const count = options.count || 8;
  if (kind === 'translate') {
    return {
      system: `너는 영어 내신 영작 출제자다. 지문의 어휘·표현을 활용한 "한국어→영어 영작" 문제를 만든다.
아래 JSON 객체 하나만 출력: { "items": [ { "ko": "한국어 문장", "model_answer": "정답 영어 문장", "points": ["채점 포인트(문법/표현)", ...] } ] }
- 지문에 나온 표현을 쓰도록 유도. 난이도 다양. ${count}문항. JSON 외 출력 금지.${customBlock(options)}`,
      user: `다음 영어 지문으로 영작 문제 ${count}개를 만들어줘.\n\n${sourceText}`,
    };
  }
  if (kind === 'order') {
    return {
      system: `너는 영어 "어순 배열" 연습 출제자다. 지문에서 가져왔거나 지문 표현에 기반한 영어 문장과 그 한국어 뜻을 준다.
아래 JSON 객체 하나만 출력: { "items": [ { "answer": "정답 영어 문장", "ko": "한국어 뜻" } ] }
- 문장은 7~16단어. ${count}문항. JSON 외 출력 금지.${customBlock(options)}`,
      user: `다음 영어 지문으로 어순 배열 문제 ${count}개를 만들어줘.\n\n${sourceText}`,
    };
  }
  if (kind === 'keyword') {
    return {
      system: `너는 "주어진 단어로 영어 문장 만들기" 연습 출제자다.
아래 JSON 객체 하나만 출력: { "items": [ { "keywords": ["단어/표현", ...], "ko": "이런 뜻이 되도록(한국어)", "model_answer": "모범 영어 문장" } ] }
- keywords는 2~4개, 지문 핵심 표현 위주. ${count}문항. JSON 외 출력 금지.${customBlock(options)}`,
      user: `다음 영어 지문으로 키워드 작문 문제 ${count}개를 만들어줘.\n\n${sourceText}`,
    };
  }
  // 국어 서술형 — 유형별로 같은 { question, model_answer, rubric } 구조를 쓰되 출제 초점만 다르게.
  const KO_WRITE = {
    essay: {
      label: '서술형 종합',
      guide: '화자·정서, 표현법과 효과, 함축적 의미, 시상 전개, 주제, 작품 비교 등 여러 유형을 골고루 섞어 실전처럼',
    },
    implied: {
      label: '함축적 의미',
      guide: "특정 시어·시구·소재의 함축적·상징적 의미를 묻는다. question에 대상 시어/구절을 따옴표로 인용하고 '~의 함축적 의미를 서술하시오' 형태로. model_answer에 표면적 의미가 아니라 작품 맥락 속 함축 의미를 담는다",
    },
    device: {
      label: '표현법·표현효과',
      guide: "구절을 인용하고, 쓰인 표현법(비유·상징·반어·역설·대구·도치·의인·설의·점층·과장 등)을 찾아 '무슨 표현법이며 그 효과가 무엇인지' 함께 서술하게 한다. model_answer에는 표현법 이름과 효과를 모두 포함",
    },
    speaker: {
      label: '화자·정서·태도',
      guide: '화자(또는 서술자)의 정서·태도를 묻되, 반드시 그 근거가 되는 시어·구절을 함께 서술하도록 한다. 정서의 변화가 있으면 그 흐름도',
    },
    flow: {
      label: '시상·서사 전개',
      guide: '시상 전개 방식(시간·공간·시선의 이동, 선경후정, 기승전결, 수미상관 등)이나 서사 구조·갈등 양상·사건 전개를 분석해 서술하게 한다',
    },
    compare: {
      label: '작품 비교·전통 계승',
      guide: '두 작품(또는 고전-현대의 연계, 한 작품 안의 두 부분)을 특정 기준(정서·표현·주제·전통 계승 양상)으로 비교 서술하게 한다. 학습지에 작품이 하나뿐이면 시어/연/화자 태도의 변화를 비교 대상으로 삼는다',
    },
  };
  if (KO_WRITE[kind]) {
    const spec = KO_WRITE[kind];
    return {
      system: `너는 대구과학고 국어 내신 서술형 출제자다. 작품 본문과 "수업 필기"를 최우선 근거로 "${spec.label}" 유형의 서술형 문제를 만든다.
아래 JSON 객체 하나만 출력: { "items": [ { "question": "서술형 문제", "model_answer": "모범답안 서술(2~4문장)", "rubric": "채점 포인트(반드시 들어가야 할 핵심어·논점)" } ] }
- 출제 초점: ${spec.guide}.
- 반드시 학습지 본문과 수업 필기에 근거할 것. 필기에 없는 해석을 지어내지 말 것.
- 난이도는 내신 실전 수준, 단순 사실 확인이 아니라 "생각을 묻는" 문제로. ${count}문항. JSON 외 출력 금지.${customBlock(options)}`,
      user: `다음 국어 학습지로 "${spec.label}" 서술형 문제 ${count}개를 만들어줘. 수업 필기를 최우선 근거로.\n\n${sourceText}`,
    };
  }
  if (kind === 'classical') {
    return {
      system: `너는 고전 문학 "현대어 풀이" 연습 출제자다. 학습지의 고전 시가·산문(또는 고어가 섞인 구절)에서 구절을 골라 현대어 풀이 문제를 만든다.
아래 JSON 객체 하나만 출력: { "items": [ { "original": "고전 원문 구절", "model_answer": "현대어 풀이(자연스러운 현대 국어)", "rubric": "핵심 고어/어휘 풀이 포인트" } ] }
- original은 학습지에 실제로 나온 고전 구절만 사용. 한 행~두 행 정도 길이로.
- 학습지에 고전 작품이 없으면, 가장 예스러운 표현·한자어가 담긴 구절을 골라 현대어로 풀이하게 한다.
- ${count}문항. JSON 외 출력 금지.${customBlock(options)}`,
      user: `다음 국어 학습지로 고전 현대어 풀이 문제 ${count}개를 만들어줘.\n\n${sourceText}`,
    };
  }
  throw new Error('알 수 없는 연습 종류: ' + kind);
}

// 빈칸 복원: 학습지 핵심 내용(특히 수업 필기)을 빈칸 처리
export function buildCloze({ subject, sourceText, options = {} }) {
  const count = options.count || 10;
  return {
    system: `너는 학습지 "빈칸 복원" 문제 출제자다. 학습지의 핵심 분석(특히 수업 필기)에서 핵심어/핵심 구절을 하나씩 빈칸으로 비운 문장을 만든다.
아래 JSON 객체 하나만 출력: { "items": [ { "sentence": "빈칸이 ____ 로 표시된 문장", "answer": "빈칸에 들어갈 말", "hint": "선택, 짧은 힌트" } ] }
- 빈칸은 문장당 1개, 반드시 "____"(밑줄4개)로 표기. 핵심 개념(화자/표현법/함축의미/주제, 또는 영어 핵심표현)을 빈칸으로.
- 학습지·필기에 있는 내용만. ${count}문항. JSON 외 출력 금지.${customBlock(options)}`,
    user: `다음 학습지로 빈칸 복원 문제 ${count}개를 만들어줘.\n\n${sourceText}`,
  };
}

// 채점 (국어 서술형 / 고전 풀이 / 영작)
const KO_GRADE_MODES = new Set(['essay', 'implied', 'device', 'speaker', 'flow', 'compare', 'classical']);
export function buildGrade({ mode, item, answer }) {
  if (KO_GRADE_MODES.has(mode)) {
    const isClassical = mode === 'classical';
    const prompt = isClassical ? (item.original || '') : (item.question || '');
    return {
      system: `너는 대구과학고 국어 선생님이다. 학생의 ${isClassical ? '고전 현대어 풀이' : '서술형 답안'}을 채점한다. 아래 JSON 하나만 출력:
{ "score": 0~100, "correct": true/false, "corrected": "학생 답을 다듬은 모범 서술", "feedback": "한국어로 짧게: 빠진 채점 포인트와 보완점", "model_answer": "모범답안" }
- 채점기준(rubric)의 핵심을 얼마나 담았는지로 평가한다. 핵심 논점을 담았으면 표현이 어설퍼도 후하게 준다. JSON 외 출력 금지.`,
      user: `${isClassical ? '고전 원문' : '문제'}: ${prompt}\n모범답안: ${item.model_answer || ''}\n채점기준: ${item.rubric || ''}\n학생 답안: ${answer}\n\n채점해줘.`,
    };
  }
  const ctx = mode === 'keyword'
    ? `키워드: ${(item.keywords || []).join(', ')}\n의도(뜻): ${item.ko || ''}\n모범답안: ${item.model_answer || ''}`
    : `한국어 문장: ${item.ko || ''}\n모범답안: ${item.model_answer || ''}`;
  return {
    system: `너는 영어 선생님이다. 학생의 영작을 채점한다. 아래 JSON 하나만 출력:
{ "score": 0~100, "correct": true/false, "corrected": "학생 문장을 자연스럽게 고친 영어", "feedback": "한국어로 짧게: 무엇이 틀렸고 왜", "model_answer": "모범답안 영어" }
- 의미가 통하면 후하게 준다. 문법·표현·자연스러움을 짚는다. JSON 외 출력 금지.`,
    user: `${ctx}\n학생 답안: ${answer}\n\n채점해줘.`,
  };
}

// ===================== 스튜디오: 데이터 표 =====================
export function buildTable({ subject, sourceText, options = {} }) {
  const koGuide = `국어면 "작품 비교표"가 가장 유용: 헤더 예) 작품 | 갈래 | 화자/서술자 | 정서·태도 | 주요 표현법 | 주제. 작품이 하나면 시어별 함축 의미 표.`;
  const enGuide = `영어면 핵심 어휘/표현 표(표현 | 뜻 | 예문) 또는 문단별 요지 표(문단 | 핵심 내용 | 기능).`;
  return {
    system: `너는 학습지 내용을 표로 정리한다. 아래 JSON 하나만 출력한다.
{ "title": "표 제목", "headers": ["열1","열2",...], "rows": [ ["...","..."], ... ] }
- ${subject === 'english' ? enGuide : koGuide}
- 모든 행의 칸 수는 headers 수와 같아야 한다. 학습지/필기에 근거, 없는 값 금지. JSON 외 출력 금지.${customBlock(options)}`,
    user: `다음 학습지를 표로 정리해줘.\n\n${sourceText}`,
  };
}
