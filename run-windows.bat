@echo off
chcp 65001 >nul
REM 윈도우(삼성 노트북)에서 더블클릭하면 실행돼.
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js가 필요해. https://nodejs.org 에서 설치하고 다시 실행해줘.
  pause
  exit /b
)
if not exist node_modules (
  echo 처음 실행 - 의존성 설치 중...
  call npm install
)
start "" http://localhost:4321
call npm start
pause
