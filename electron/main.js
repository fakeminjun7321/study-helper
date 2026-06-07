'use strict';
// Electron 데스크탑 래퍼 (CommonJS — electron/ 폴더에 자체 package.json {"type":"commonjs"} 있음)
// N-API 네이티브 모듈·동적 import 안정성을 위해 ESM 대신 CJS로 유지.

const { app, BrowserWindow, shell, dialog } = require('electron');
const path = require('node:path');
const { createServer } = require('node:net');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs');

// 패키지 앱 폴더는 읽기 전용 → 런타임 데이터는 userData(쓰기 가능)로.
process.env.STUDY_DATA_DIR = app.getPath('userData');

// 크래시 진단용 로그
const LOG_DIR = app.getPath('userData');
const LOG_FILE = path.join(LOG_DIR, 'inmun-master.log');
function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  try { fs.mkdirSync(LOG_DIR, { recursive: true }); } catch {}
  try { fs.appendFileSync(LOG_FILE, line); } catch {}
  console.log(msg);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
    s.on('error', reject);
  });
}

let win;

async function createWindow() {
  let port;
  try {
    port = await freePort();
    process.env.PORT = String(port);
    log(`Starting server on port ${port}`);
  } catch (err) {
    log(`freePort error: ${err}`);
    dialog.showErrorBox('포트 오류', String(err));
    app.quit();
    return;
  }

  // ESM server.js를 CJS에서 동적 import 후, 실제로 listen 시작될 때까지 대기
  try {
    const serverPath = path.join(__dirname, '..', 'server.js');
    log(`Loading server from: ${serverPath}`);
    const serverUrl = pathToFileURL(serverPath).href;
    const { startServer } = await import(serverUrl);
    log('Server module loaded, starting...');
    await new Promise((resolve, reject) => {
      const srv = startServer(port);
      srv.once('listening', resolve);
      srv.once('error', reject);
      setTimeout(resolve, 4000); // listening 이벤트를 놓쳐도 진행(타임아웃 안전장치)
    });
    log('Server started (listening)');
  } catch (err) {
    log(`Server start error:\n${err.stack || err}`);
    dialog.showErrorBox('서버 시작 오류', err.stack || String(err));
    app.quit();
    return;
  }

  win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 960,
    minHeight: 600,
    title: '인문 마스터',
    backgroundColor: '#f6f7f9',
    webPreferences: { contextIsolation: true },
  });

  // about:blank(인쇄/PDF)·localhost는 내부 허용, 외부 링크는 기본 브라우저로
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!url || url === 'about:blank' ||
        url.startsWith('http://localhost') ||
        url.startsWith('http://127.0.0.1')) {
      return { action: 'allow' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  // 서버는 127.0.0.1에 바인딩되므로 창도 정확히 127.0.0.1로 로드한다.
  // (localhost는 macOS에서 IPv6 ::1로 풀려 IPv4 리스너에 연결 실패할 수 있음)
  const tryLoad = (n = 0) => {
    win.loadURL(`http://127.0.0.1:${port}`).catch(() => {
      if (n < 40) setTimeout(() => tryLoad(n + 1), 300);
      else log('loadURL failed after 40 retries');
    });
  };
  tryLoad();
}

app.whenReady().then(async () => {
  log(`App ready — Electron ${process.versions.electron}, Node ${process.versions.node}`);
  await createWindow();

  // 자동 업데이트 (GitHub Releases). Windows 무서명 OK, macOS 무서명은 수동.
  try {
    const { autoUpdater } = require('electron-updater');
    autoUpdater.autoDownload = true;
    autoUpdater.on('update-downloaded', async () => {
      if (!win) return;
      const r = await dialog.showMessageBox(win, {
        type: 'info',
        buttons: ['지금 재시작', '나중에'],
        defaultId: 0,
        message: '새 버전이 준비됐어요. 재시작하면 업데이트됩니다.',
      });
      if (r.response === 0) autoUpdater.quitAndInstall();
    });
    autoUpdater.checkForUpdatesAndNotify().catch(() => {});
  } catch (e) {
    log(`auto-updater load error: ${e}`);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
