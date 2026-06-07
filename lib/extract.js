// 업로드된 소스(PDF/이미지/텍스트)를 AI로 읽어 구조화 JSON으로 추출한다.
import { chatJson, capabilities } from './ai/provider.js';
import { pdfToImages } from './pdf.js';
import { EXTRACT_SYSTEM, buildExtractUser, mergeExtractions } from './prompts.js';
import { mediaTypeForExt } from './util.js';
import { isAudioFile, transcribeAudio } from './transcribe.js';
import { getSettings } from './store.js';

function extOf(name) {
  const m = (name || '').match(/\.([a-z0-9]+)$/i);
  return m ? m[1].toLowerCase() : '';
}

async function extractImageBatch(imageParts, hint) {
  const content = [{ type: 'text', text: buildExtractUser(hint) }, ...imageParts];
  return chatJson({
    system: EXTRACT_SYSTEM,
    messages: [{ role: 'user', content }],
    maxTokens: 8000,
    temperature: 0.2,
  });
}

export async function extractSource({ buffer, filename, mimetype, subjectHint }) {
  const ext = extOf(filename);
  const mt = mimetype || mediaTypeForExt(ext);
  const caps = capabilities();

  // 오디오(수업 녹음) → 로컬 Whisper 전사
  if (isAudioFile(filename, mt)) {
    const s = getSettings();
    const { text, seconds } = await transcribeAudio(buffer, {
      model: s.transcription?.model || 'Xenova/whisper-base',
      language: s.transcription?.language || 'korean',
    });
    const extraction = {
      subject: subjectHint === '영어' ? 'english' : subjectHint === '국어' ? 'korean' : 'unknown',
      title: `${filename} (수업 녹음 전사)`,
      works: [], vocab: [], activities: [],
      transcript: text,
      page_summary: `수업 녹음 전사본 (약 ${Math.max(1, Math.round(seconds / 60))}분)`,
    };
    return { extraction, meta: { kind: 'audio', seconds } };
  }

  // 텍스트 파일
  if (ext === 'txt' || ext === 'md' || (mt && mt.startsWith('text/'))) {
    const text = buffer.toString('utf8').slice(0, 60000);
    const ex = await chatJson({
      system: EXTRACT_SYSTEM,
      messages: [{ role: 'user', content: `${buildExtractUser(subjectHint)}\n\n=== 학습지 텍스트 ===\n${text}` }],
      maxTokens: 8000,
      temperature: 0.2,
    });
    return { extraction: ex, meta: { pages: 1, kind: 'text' } };
  }

  // 이미지 파일
  if (mt && mt.startsWith('image/')) {
    const part = { type: 'image', mediaType: mt, data: buffer.toString('base64') };
    const ex = await extractImageBatch([part], subjectHint);
    return { extraction: ex, meta: { pages: 1, kind: 'image' } };
  }

  // PDF
  if (ext === 'pdf' || mt === 'application/pdf') {
    // Claude는 PDF를 통째로 받아 OCR까지 한다 → 한 번에 처리(가장 정확·저렴)
    if (caps.supportsPdf) {
      const part = { type: 'pdf', data: buffer.toString('base64') };
      const content = [{ type: 'text', text: buildExtractUser(subjectHint) }, part];
      const ex = await chatJson({
        system: EXTRACT_SYSTEM,
        messages: [{ role: 'user', content }],
        maxTokens: 12000,
        temperature: 0.2,
      });
      return { extraction: ex, meta: { pages: null, kind: 'pdf-direct' } };
    }
    // 그 외 공급자: 페이지를 이미지로 렌더링해서 배치로 처리
    const { images, numPages, truncated } = await pdfToImages(buffer, { maxPages: 40 });
    const BATCH = 4;
    const parts = [];
    for (let i = 0; i < images.length; i += BATCH) {
      const batch = images.slice(i, i + BATCH).map((im) => ({ type: 'image', mediaType: im.mediaType, data: im.data }));
      try {
        const ex = await extractImageBatch(batch, subjectHint);
        parts.push(ex);
      } catch (e) {
        parts.push({ page_summary: `(${i + 1}~${i + batch.length}쪽 추출 실패: ${e.message})` });
      }
    }
    const merged = mergeExtractions(parts);
    return { extraction: merged, meta: { pages: numPages, kind: 'pdf-images', truncated } };
  }

  throw new Error(`지원하지 않는 파일 형식입니다: ${ext || mt}`);
}
