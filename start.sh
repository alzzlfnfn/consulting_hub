#!/bin/sh
# AX Consulting Hub을 이 컴퓨터에서 바로 켭니다 (Mac, Linux).
#   ./start.sh
# 처음 한 번은 필요한 것을 설치하느라 몇 분 걸립니다. 그다음부터는 바로 켜집니다.
# 로그인 없이 쓰는 방식이고, 데이터는 이 폴더의 backend/ax-local.db 와 backend/recordings 에만 남습니다.
# 끄려면 이 창에서 Ctrl+C 를 누릅니다.
#
# 바꿀 수 있는 것 (앞에 붙여 실행):
#   WEB_PORT=8080   화면 주소의 포트
#   API_PORT=8000   안쪽 서버의 포트
#   PYTHON=python3.12   쓸 파이썬
set -eu
cd "$(dirname "$0")"

WEB_PORT="${WEB_PORT:-8080}"
API_PORT="${API_PORT:-8000}"

fail() { printf '\n%s\n' "$1" >&2; exit 1; }

# 파이썬은 3.11~3.13만 씁니다(3.12 권장). 더 새 판에는 아직 맞는 부품이 없어 설치가 되지 않습니다.
fits() { "$1" -c 'import sys; sys.exit(0 if (3, 11) <= sys.version_info[:2] <= (3, 13) else 1)' 2>/dev/null; }
if [ -n "${PYTHON:-}" ]; then
  fits "$PYTHON" || fail "PYTHON=$PYTHON 은 쓸 수 없습니다. Python 3.11~3.13이어야 합니다 (3.12 권장)."
else
  for name in python3.12 python3.13 python3.11 python3; do
    if command -v "$name" >/dev/null 2>&1 && fits "$name"; then PYTHON="$name"; break; fi
  done
fi
[ -n "${PYTHON:-}" ] || fail "Python 3.12를 찾지 못했습니다. 설치한 뒤 다시 실행하세요. (https://www.python.org/downloads/release/python-3120/)
다른 곳에 깔려 있으면 알려 주세요: PYTHON=/경로/python3.12 ./start.sh"
command -v npm >/dev/null 2>&1 || fail "Node.js를 찾지 못했습니다. Node.js를 설치한 뒤 다시 실행하세요. (https://nodejs.org)"

if [ ! -x backend/.venv/bin/python ]; then
  echo "처음 실행: 서버에 필요한 것을 설치합니다…"
  "$PYTHON" -m venv backend/.venv
  backend/.venv/bin/python -m pip install --quiet --upgrade pip
  backend/.venv/bin/python -m pip install --quiet -r backend/requirements.txt \
    || { rm -rf backend/.venv; fail "설치하지 못했습니다. 인터넷 연결을 확인한 뒤 다시 실행하세요."; }
fi
if [ ! -d frontend/node_modules ]; then
  echo "처음 실행: 화면에 필요한 것을 설치합니다…"
  (cd frontend && npm ci --no-audit --no-fund)
fi

# 요약과 분석은 이 컴퓨터에 Claude Code가 설치되고 로그인되어 있을 때만 됩니다. 녹음은 그것 없이도 됩니다.
if command -v claude >/dev/null 2>&1; then AI=true; else AI=false; fi

export AX_LOCAL_MODE=true
export AX_CODEX_ENABLED="${AX_CODEX_ENABLED:-$AI}"
export DATABASE_URL="${DATABASE_URL:-sqlite:///./ax-local.db}"
export AX_PLAIN_TITLE=1
# 다른 사람에게 보내는 주소(설문, 검토)는 이 컴퓨터의 주소로 만듭니다.
export AX_SHARE_ORIGIN="${AX_SHARE_ORIGIN:-http://localhost:$WEB_PORT}"
if [ "$API_PORT" = "8000" ]; then
  export APP_ORIGIN="${APP_ORIGIN:-http://localhost:$WEB_PORT}"
else
  export AX_API_TARGET="http://127.0.0.1:$API_PORT"
  export APP_ORIGIN="${APP_ORIGIN:-http://localhost:$WEB_PORT,http://127.0.0.1:$API_PORT}"
fi

(cd backend && exec .venv/bin/python -m uvicorn app:app --host 127.0.0.1 --port "$API_PORT") &
SERVER=$!
trap 'kill $SERVER 2>/dev/null || true' EXIT INT TERM

echo
echo "켜는 중입니다. 잠시 뒤 브라우저에서 여세요:  http://localhost:$WEB_PORT"
[ "$AI" = true ] || echo "(이 컴퓨터에 Claude Code가 없어 요약과 분석은 꺼져 있습니다. 녹음과 자료 올리기는 됩니다.)"
echo "끄려면 Ctrl+C"
echo
cd frontend
npx vite --port "$WEB_PORT" --strictPort --host localhost
