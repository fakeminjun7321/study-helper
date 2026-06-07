// PDF 처리: 페이지를 PNG 이미지로 렌더링하거나(스캔본 → vision 모델용)
// 텍스트만 추출한다(디지털 PDF용). pdfjs-dist + @napi-rs/canvas(프리빌트)를 쓴다.
// 두 패키지는 optionalDependencies라, 없으면 명확한 에러를 던진다.

let _pdfjs = null;
async function getPdfjs() {
  if (_pdfjs) return _pdfjs;
  try {
    _pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  } catch (e) {
    throw new Error('pdfjs-dist가 설치되어 있지 않습니다. `npm install` 을 다시 실행하세요.');
  }
  return _pdfjs;
}

let _canvasMod = null;
async function getCanvas() {
  if (_canvasMod) return _canvasMod;
  try {
    _canvasMod = await import('@napi-rs/canvas');
  } catch (e) {
    throw new Error('@napi-rs/canvas가 설치되어 있지 않습니다. `npm install` 을 다시 실행하세요.');
  }
  return _canvasMod;
}

// pdfjs가 Node에서 캔버스를 만들 때 쓰는 팩토리
function makeCanvasFactory(createCanvas) {
  return class NodeCanvasFactory {
    create(width, height) {
      const canvas = createCanvas(Math.ceil(width), Math.ceil(height));
      return { canvas, context: canvas.getContext('2d') };
    }
    reset(cc, width, height) {
      cc.canvas.width = Math.ceil(width);
      cc.canvas.height = Math.ceil(height);
    }
    destroy(cc) {
      if (cc.canvas) {
        cc.canvas.width = 0;
        cc.canvas.height = 0;
      }
      cc.canvas = null;
      cc.context = null;
    }
  };
}

export async function pdfToImages(buffer, { longEdge = 1600, maxPages = 40, quality = 82 } = {}) {
  const pdfjs = await getPdfjs();
  const { createCanvas } = await getCanvas();
  const CanvasFactory = makeCanvasFactory(createCanvas);

  const doc = await pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    isEvalSupported: false,
    CanvasFactory,
  }).promise;

  const total = Math.min(doc.numPages, maxPages);
  const images = [];
  for (let i = 1; i <= total; i++) {
    const page = await doc.getPage(i);
    const base = page.getViewport({ scale: 1 });
    // 긴 변이 longEdge가 되도록 스케일 (vision OCR엔 이 정도면 충분, 페이로드 절감)
    const scale = Math.max(1, Math.min(3, longEdge / Math.max(base.width, base.height)));
    const viewport = page.getViewport({ scale });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const context = canvas.getContext('2d');
    await page.render({ canvasContext: context, viewport, canvasFactory: new CanvasFactory() }).promise;
    const jpg = await canvas.encode('jpeg', quality);
    images.push({ mediaType: 'image/jpeg', data: jpg.toString('base64') });
    page.cleanup();
  }
  await doc.destroy();
  return { images, numPages: doc.numPages, truncated: doc.numPages > maxPages };
}

export async function pdfToText(buffer, { maxPages = 50 } = {}) {
  const pdfjs = await getPdfjs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), useSystemFonts: true }).promise;
  const total = Math.min(doc.numPages, maxPages);
  let out = '';
  for (let i = 1; i <= total; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const text = content.items.map((it) => it.str).join(' ');
    out += text + '\n\n';
    page.cleanup();
  }
  await doc.destroy();
  return out.trim();
}
