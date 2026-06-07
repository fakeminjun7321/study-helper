# 데스크탑 앱 (macOS .dmg / Windows 설치파일)

웹앱을 그대로 감싼 **Electron** 데스크탑 앱이다. 로컬 기능(Whisper 전사·ffmpeg·파일·API 키)은 전부 그대로 동작하고,
런타임 데이터는 앱 폴더가 아니라 **userData**(쓰기 가능)에 저장된다.

## 0. 한 번만: 릴리스용 새 repo 만들기

자동 업데이트 피드로 쓸 **공개 GitHub repo**를 하나 만든다 (네 `quilo-app`처럼 배포 전용):

```
repo 이름: inmun-master   (소유자: fakeminjun7321)
```

이름을 바꾸려면 `package.json` → `build.publish.repo` 한 줄만 고치면 된다.

## 1. 개발 중 실행 (창 띄워보기)

```bash
npm install
npm run electron
```

## 2. 설치파일 빌드

```bash
npm run dist:mac     # → dist/InmunMaster-<버전>-arm64.dmg (+ x64)
npm run dist:win     # → dist/InmunMaster-<버전>-x64.exe (NSIS 설치파일)
```

- macOS 앱은 **무서명**이다. 처음 열 때 "확인되지 않은 개발자" 또는 "Apple이 악성 소프트웨어가 있는지 확인할 수 없음" 경고가 뜨는 것이 정상이다.
- 여는 방법: Finder에서 앱을 우클릭 → 열기 → 다시 열기. 그래도 막히면 시스템 설정 → 개인정보 보호 및 보안 → "확인 없이 열기"를 누른다.
- Windows exe를 **맥에서 크로스 빌드**하려면 wine이 필요하다(네 Quilo 빌드 환경과 동일). 윈도우에서 직접 빌드하면 wine 불필요.
- 번들에 onnxruntime·ffmpeg·Electron이 들어가서 설치파일이 크다(수백 MB). 정상이다.

## 3. 업데이트 방식

무서명 macOS 앱은 자동 업데이트보다 **새 DMG를 다시 받아 덮어쓰기**가 가장 단순하다.
Windows는 NSIS 설치파일을 새로 실행하면 된다.

```bash
# 1) package.json 의 "version" 을 올린다 (예: 0.1.0 → 0.1.1)
# 2) 다시 빌드한다
npm run dist:mac
npm run dist:win
```

`npm run publish`와 `electron-updater`는 GitHub Releases 자동 업데이트용으로 남겨둘 수 있지만,
macOS에서 경고 없이 자동 업데이트까지 하려면 Apple Developer ID 서명과 공증이 필요하다.

## 메모
- 아이콘: `build/icon.png`(1024px) 하나로 mac `.icns` / win `.ico` 자동 생성.
- 데이터 위치(설치 후): macOS `~/Library/Application Support/InmunMaster/`, Windows `%APPDATA%\InmunMaster\`.
- 빌드 산출물은 `dist/`(gitignore).
