#!/bin/bash
# 맥에서 더블클릭하면 실행돼. (처음 한 번은 우클릭 → 열기)
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "❌ Node.js가 필요해. https://nodejs.org 에서 설치하고 다시 실행해줘."
  read -n 1 -s -r -p "아무 키나 누르면 닫혀요"
  exit 1
fi
if [ ! -d node_modules ]; then
  echo "📦 처음 실행 — 의존성 설치 중…"
  npm install
fi
( sleep 1.2; open "http://localhost:4321" ) &
npm start
