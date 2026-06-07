// 수업 녹음 → 텍스트 전사 (완전 로컬). ffmpeg-static로 디코드 + @xenova/transformers Whisper.
// 모델은 첫 사용 시 자동 다운로드되어 models/ 에 캐시된다. 맥·윈도우 공통(프리빌트 바이너리).
import { execFileSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';
import { pipeline, env } from '@xenova/transformers';
import { DIRS, ensureDir } from './paths.js';

env.cacheDir = ensureDir(DIRS.models);
env.allowRemoteModels = true;

const AUDIO_EXT = ['m4a', 'mp3', 'wav', 'aac', 'ogg', 'oga', 'opus', 'flac', 'aiff', 'aif', 'wma', 'webm', 'mp4', 'm4b'];

export function isAudioFile(name = '', mimetype = '') {
  const ext = (name.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase();
  if (ext && AUDIO_EXT.includes(ext)) return true;
  return /^audio\//.test(mimetype) || mimetype === 'video/mp4' || mimetype === 'video/webm';
}

// 모델 인스턴스는 비싸므로 모델명별로 한 번만 로드(싱글톤)
const _asr = new Map();
function getASR(model) {
  if (!_asr.has(model)) {
    _asr.set(model, pipeline('automatic-speech-recognition', model));
  }
  return _asr.get(model);
}

// 오디오 버퍼 → 16kHz mono Float32Array (ffmpeg stdin 파이프)
function decodeToPCM(buffer) {
  const raw = execFileSync(ffmpegPath, ['-i', 'pipe:0', '-ar', '16000', '-ac', '1', '-f', 'f32le', '-'], {
    input: buffer,
    maxBuffer: 1 << 30, // 최대 1GB stdout (긴 녹음 대비)
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const f32 = new Float32Array(raw.length / 4);
  for (let i = 0; i < f32.length; i++) f32[i] = raw.readFloatLE(i * 4);
  return f32;
}

export async function transcribeAudio(buffer, { model = 'Xenova/whisper-base', language = 'korean' } = {}) {
  const audio = decodeToPCM(buffer);
  const seconds = audio.length / 16000;
  const asr = await getASR(model);
  const out = await asr(audio, {
    language,
    task: 'transcribe',
    chunk_length_s: 30,
    stride_length_s: 5,
    return_timestamps: false,
  });
  return { text: (out.text || '').trim(), seconds };
}
