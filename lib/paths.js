// 런타임에 쓰는 폴더 경로. 웹 모드(node server.js)에선 프로젝트 폴더 안에,
// 데스크탑(Electron) 패키지에선 STUDY_DATA_DIR(=userData, 쓰기 가능)로 자동 분기.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_ROOT = process.env.STUDY_DATA_DIR || path.join(__dirname, '..');

export const DIRS = {
  data: path.join(DATA_ROOT, 'data'),
  uploads: path.join(DATA_ROOT, 'uploads'),
  models: path.join(DATA_ROOT, 'models'),
  generated: path.join(DATA_ROOT, 'generated'),
};

export function ensureDir(p) {
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
  return p;
}
