# AX Consulting Hub — Phase 1

사내 AX 담당자가 로그인하고 소속 조직의 프로젝트를 생성·조회·편집하는 기반입니다. 진행 단계는 접수 → 인터뷰 → 기획 → 검토 → 완료이며, Phase 1에서는 화면에서 직접 변경합니다.

- `frontend/`: React, TypeScript, Vite. Nginx가 빌드 결과를 제공하고 API를 같은 출처로 연결합니다.
- `backend/`: Python 3.12, FastAPI, SQLAlchemy. 계정 발급 CLI와 API 테스트를 포함합니다.
- `compose.yaml`: 웹, API, PostgreSQL. PostgreSQL은 영속 볼륨을 사용합니다.
- [설계 및 API 계약](docs/phase-1.md)

## 내려받아 바로 켜기 (Mac, Linux)

Python 3.12(3.11~3.13)와 Node.js만 있으면 됩니다. 내려받은 폴더에서 한 줄을 실행합니다.

```sh
./start.sh
```

처음 한 번은 필요한 것을 설치하느라 몇 분 걸립니다. 끝나면 [http://localhost:8080](http://localhost:8080)을 엽니다. 끌 때는 그 창에서 Ctrl+C를 누릅니다.

- 로그인 없이 쓰는 빈 작업 공간으로 시작합니다. 데이터는 이 폴더 안(`backend/ax-local.db`, `backend/recordings/`)에만 남습니다.
- **녹음**은 바로 됩니다. 프로젝트의 자료에서 마이크 녹음을 시작하고, 브라우저의 마이크 권한을 허용하세요. 주소가 `localhost`여야 브라우저가 마이크를 엽니다.
- **녹음을 글로 바꾸기(전사)**는 따로 준비해야 합니다(아래 "앱에서 인터뷰 녹음과 전사"). 준비하지 않아도 녹음은 저장되고, 글 파일(.txt)을 직접 올려 쓸 수 있습니다.
- **요약과 분석**은 이 컴퓨터에 Claude Code가 설치되고 로그인되어 있을 때만 됩니다.
- ClickUp, 메일, Google 연결은 `.env`(`.env.example` 참고)에 값을 넣기 전까지 꺼져 있습니다.
- 포트를 바꾸려면 `WEB_PORT=8181 API_PORT=8101 ./start.sh`, 파이썬을 지정하려면 `PYTHON=/경로/python3.12 ./start.sh`.

아래는 같은 일을 손으로 하는 방법입니다.

## 로컬 실행 — 로그인 없이 사용

Python 3.12와 Node.js가 필요합니다. 프로젝트 디렉터리에서 백엔드를 실행합니다.

```sh
cd backend
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
AX_LOCAL_MODE=true DATABASE_URL=sqlite:///./ax-local.db .venv/bin/python -m uvicorn app:app --host 127.0.0.1
```

별도 터미널에서 프로젝트 디렉터리 기준으로 프런트엔드를 실행합니다.

```sh
cd frontend
npm ci
npm run dev -- --host localhost
```

[http://localhost:8080](http://localhost:8080)을 열면 계정 생성 없이 로컬 프로젝트 목록이 나옵니다. 기존 로그인 모드의 프로젝트는 별도 SQLite 파일에 유지됩니다. 로그인 없는 모드는 로컬에서만 사용하세요.

## Docker Compose로 로컬 실행

맥의 데이터를 그대로 옮겨 다른 서버에 띄우는 방법은 [docs/DEPLOY.md](docs/DEPLOY.md)에 있습니다. 아래는 로그인 방식의 빈 환경입니다.

Docker Engine과 Docker Compose v2가 필요합니다. 프로젝트 디렉터리에서 실행하세요.

```sh
cp .env.example .env
openssl rand -hex 24
# 위 출력을 .env의 POSTGRES_PASSWORD에 입력합니다.
docker compose up --build -d --wait
docker compose exec api python app.py 'AX 기획팀' tester@example.test
```

계정 비밀번호를 프롬프트에서 두 번 입력한 뒤 [웹 화면](http://localhost:8080)에서 로그인합니다. 브라우저 주소는 `APP_ORIGIN`과 일치해야 합니다. [API 명세](http://localhost:8080/api/docs)와 [상태 확인](http://localhost:8080/api/health)도 같은 주소에서 열립니다.

다른 조직을 확인하려면 다른 조직명과 이메일로 계정을 발급하세요. 조직명이 같으면 기존 조직에 계정이 추가됩니다. `docker compose down`은 컨테이너를 중지하고 데이터 볼륨을 유지합니다.

## 테스트

API 테스트는 Python 3.12와 격리된 SQLite 파일을 사용합니다.

```sh
cd backend
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements-test.txt
.venv/bin/python -m pytest -q
```

브라우저 테스트는 실행 중인 앱에 접속해 합성 프로젝트를 생성합니다. 테스트 전용 환경 및 계정을 사용하세요. 기본 이메일은 `tester@example.test`이며 기본 테스트 비밀번호는 `test-password-only`입니다. 다른 값은 `AX_TEST_EMAIL`, `AX_TEST_PASSWORD`로 지정할 수 있습니다.

```sh
cd frontend
npm ci
npm run build
npx playwright install chromium
npm run test:e2e
```

설치된 Chrome으로 실행하려면 Chromium 설치 대신 `AX_TEST_BROWSER=chrome npm run test:e2e`를 사용합니다.

Docker 없이 개발할 때는 `backend/`에서 `.venv/bin/python app.py 'AX 기획팀' tester@example.test`로 계정을 만든 뒤 `.venv/bin/python -m uvicorn app:app`을 실행합니다. 별도 터미널에서 `frontend/`의 `npm run dev`를 실행하면 동일한 주소에서 접속할 수 있습니다. 이 경우 기본 데이터베이스는 백엔드 디렉터리의 SQLite 파일이며, `DATABASE_URL`로 별도 PostgreSQL을 지정할 수 있습니다.

## 로컬 Codex Runner

터미널에서 `codex login status`로 로그인 상태를 확인합니다. 로컬 백엔드 실행 명령에 `AX_CODEX_ENABLED=true`를 추가하세요. PATH에 Codex CLI가 없으면 `AX_CODEX_BIN`에 실행 파일 경로를 지정합니다.

에이전트 모델에서 `claude-` 모델을 고르면 Claude Code CLI(`claude -p`)로 실행합니다. 터미널에서 `claude auth login`으로 로그인하거나 `ANTHROPIC_API_KEY`를 설정하세요. PATH에 `claude`가 없으면 Claude 데스크톱 앱에 포함된 CLI를 찾고, 다른 경로는 `AX_CLAUDE_BIN`으로 지정합니다.

프로젝트의 **자료**에서 에이전트 카드를 펼쳐 지침을 저장하고 실행합니다. Agent 1은 대면 인터뷰 전사 TXT 한 개로 실행할 수 있습니다. 텍스트 설문 응답(TXT, CSV, TSV, JSON)을 올리면 함께 참고합니다. MP4는 자료로 저장되며 전사 TXT를 별도로 올립니다. 분석할 텍스트 파일은 각각 200 KB 이하여야 합니다. Agent 2와 3은 앞 단계 결과를 쓰고, Agent 4는 승인된 기획서를 사용합니다. 이전 단계를 다시 실행하면 이후 결과와 승인을 초기화합니다.

실행 시 입력 텍스트가 Codex 모델로 전달됩니다. 현재는 합성 테스트 자료로 검증하세요.

## 앱에서 인터뷰 녹음과 전사

OpenWhispr 데스크톱 앱을 실행하고 한국어를 지원하는 로컬 모델을 설치합니다. Node.js가 있는 환경에서 OpenWhispr CLI를 설치하고 `openwhispr doctor`로 로컬 연결을 확인하세요. CLI가 PATH에 없으면 백엔드를 실행할 때 `AX_OPENWHISPR_BIN`에 실행 파일 경로를 지정합니다.

프로젝트의 **자료 → 대면 인터뷰 → 녹음 파일**에서 **마이크 녹음 시작**을 누릅니다. 브라우저 마이크 권한을 허용하고 인터뷰 후 **녹음 종료 및 저장**을 누르세요. 녹음이 저장되고, 전사 준비가 완료되어 있으면 자동으로 전사합니다. 모델 설치를 마친 뒤 **전사 상태 다시 확인**을 누르세요. 저장된 녹음은 목록에서 **OpenWhispr 전사** 또는 **전사 재시도**를 누를 수 있습니다. 전사 원문을 확인한 뒤 전체 실행으로 분석을 시작합니다. 녹음 파일당 업로드 한도는 25 MB입니다.

[OpenWhispr CLI 설치 및 로컬 전사 안내](https://github.com/OpenWhispr/openwhispr-cli)

## Google 폼 응답으로 대면 인터뷰 질문지 자동 생성

로컬 백엔드는 약 1분마다 연결된 응답 시트를 확인합니다. 프로젝트에 해당하는 응답이 추가되거나 바뀌면 Agent 0이 질문지를 다시 만들고, 프로젝트의 **대면 인터뷰 노드 → 대면 인터뷰 질문지**에서 결과를 볼 수 있습니다. 처음 연결할 때는 시트에 이미 있는 응답도 사용합니다.

### 앱에서 Google 계정 연결

Google Cloud 프로젝트에서 Sheets API를 활성화하고 OAuth 동의 화면과 **웹 애플리케이션** 클라이언트를 설정합니다. 승인된 리디렉션 URI는 `http://localhost:8080/api/google-survey/callback`입니다. 다른 주소에서 앱을 실행한다면 `APP_ORIGIN`과 리디렉션 URI의 출처를 맞춥니다. OAuth 앱이 테스트 상태라면 로그인할 Google 계정을 테스트 사용자에 추가합니다.

로컬 백엔드를 `AX_CODEX_ENABLED=true`로 실행합니다. 앱에서 **프로젝트 → Google 설문 설정 → Google OAuth 설정**을 열고 클라이언트 ID와 보안 비밀번호를 저장합니다. 이 설정은 로컬 DB에 저장되며 프로젝트들이 공유합니다. 이어서 응답 시트 링크와 탭 이름을 입력하고 Google 계정으로 로그인합니다. 기존 서버 환경변수 설정도 사용할 수 있습니다. 시트가 여러 프로젝트에 연결되면 각 프로젝트마다 고유한 `프로젝트 코드`가 필요합니다. 이 방식은 Google 계정의 읽기 권한을 사용하며 갱신 토큰은 로컬 DB에 저장합니다.

### 서비스 계정으로 연결

1. Google Cloud에서 Sheets API를 활성화하고 서비스 계정을 만든 뒤, 응답 시트를 서비스 계정 이메일에 **뷰어**로 공유합니다. 서비스 계정 인증 파일은 저장소 외부에 둡니다.
2. 백엔드 의존성을 설치하고 아래 환경변수로 로컬 서버를 시작합니다. 프로젝트 ID는 앱의 `/api/projects`에서 확인할 수 있습니다.

```sh
cd backend
.venv/bin/python -m pip install -r requirements.txt
export GOOGLE_APPLICATION_CREDENTIALS=/absolute/path/to/service-account.json
export AX_SURVEY_SHEET_ID=<응답 시트 ID>
export AX_SURVEY_SHEET_TAB='설문지 응답 시트1'
export AX_SURVEY_PROJECTS='{"f72d1b2b-a6dc-4ac7-9c96-01905faafefc":null}'
AX_LOCAL_MODE=true AX_CODEX_ENABLED=true DATABASE_URL=sqlite:///./ax-local.db .venv/bin/python -m uvicorn app:app --host 127.0.0.1
```

위 설정은 현재 시트의 응답을 로컬 **테스트** 프로젝트 한 곳에 연결합니다. 같은 폼을 여러 프로젝트에서 사용하려면 폼에 `프로젝트 코드` 문항을 추가하고, `AX_SURVEY_PROJECTS`를 `{"프로젝트ID1":"AX-01","프로젝트ID2":"AX-02"}`처럼 설정합니다.

### 새 설문 응답 자동 처리

사전 인터뷰 설문 노드에서 Google 계정을 연결합니다. 한 프로젝트만 사용하는 응답 탭은 코드 없이 처리할 수 있습니다. 여러 프로젝트가 같은 탭을 쓰면 응답 시트의 `프로젝트 코드` 열로 구분합니다. **새 응답 자동 처리**에서 자동 생성을 켜고 저장합니다. 첫 시트 확인은 기존 응답을 기준으로 기록하며, 그 이후 확인되는 새 응답부터 질문지를 생성합니다. 같은 응답을 다시 확인해도 처리 기록은 하나만 남습니다.

메일과 ClickUp은 선택 사항입니다. 앱에서 수신 주소와 ClickUp 목록 ID를 설정하고, 백엔드를 실행하는 프로세스에 아래 환경변수를 설정합니다.

- 메일은 SSL SMTP 서버를 사용합니다. `AX_SMTP_HOST`, `AX_SMTP_FROM`, 필요하면 `AX_SMTP_USER`, `AX_SMTP_PASSWORD`를 설정합니다. 기본 포트는 465이며 `AX_SMTP_PORT`로 변경할 수 있습니다.
- ClickUp은 지정한 목록에 작업을 생성할 권한이 있는 `AX_CLICKUP_TOKEN`이 필요합니다.

자동 처리는 백엔드가 켜져 있을 때 동작합니다. 상태가 **실패**이면 실패한 단계만 다시 시도할 수 있습니다. **전송 확인 필요** 또는 중단된 **전송 중** 상태는 중복 발송을 피하기 위해 메일함이나 ClickUp에서 먼저 확인합니다.


로컬 백엔드에서는 프로젝트 루트의 `.env`에 `AX_CLICKUP_TOKEN=토큰값`을 저장해 두면 시작할 때 자동으로 읽습니다. 실행 환경에 이미 토큰이 있으면 그 값을 우선합니다. `.env`는 Git에서 제외되며, 토큰을 변경한 뒤에는 백엔드를 다시 시작합니다.

### 노드별 프롬프트, 스킬, MCP, A2A

노드를 선택해 **실행 설정**에서 기본 지침, 추가 프롬프트, 모델, 스킬 지침을 편집합니다. Markdown 스킬 파일을 추가하면 파일의 텍스트가 실행 지침으로 전달됩니다. 사용자 에이전트는 워크플로우에 먼저 저장하면 MCP와 A2A를 선택할 수 있습니다.

워크플로우 채팅에서 노드를 선택한 뒤 “이 노드에 research-synthesis 스킬을 추가해줘” 또는 “이 노드에 catalog MCP를 연결해줘”라고 요청하고 변경안을 적용할 수 있습니다. 스킬은 내장 목록과 서버의 `~/.codex/skills/<이름>/SKILL.md`, 프로젝트의 `.agents/skills/<이름>/SKILL.md`에서 찾습니다. 스킬 본문은 노드의 실행 지침에 추가되며, MCP는 아래에 등록한 서버 이름을 사용합니다.

로컬 프로젝트의 `.env`에 아래처럼 신뢰할 수 있는 서버의 주소를 등록하고 백엔드를 다시 시작하세요.

```dotenv
AX_AGENT_MCP_ENDPOINTS={"catalog":"https://mcp.example.test/mcp"}
AX_AGENT_A2A_ENDPOINTS={"reviewer":"https://a2a.example.test/rpc"}
```

MCP는 원격 HTTP 서버 주소를 Codex 실행에 전달합니다. A2A는 v0.3 JSON-RPC `message/send`로 현재 노드의 입력을 보내고, 동기 완료 응답의 텍스트를 분석에 사용합니다. 노드가 사용하는 자료가 선택한 서버로 전달될 수 있으므로, 접근 권한과 사용 목적을 확인한 서버만 등록하세요.

## 데이터베이스

기본은 파일 하나(SQLite)이고, `DATABASE_URL`에 PostgreSQL 주소를 주면 PostgreSQL을 씁니다.

```bash
DATABASE_URL=postgresql+psycopg://사용자:비밀번호@호스트/ax_hub
```

- 데이터 옮기기: `cd backend && .venv/bin/python migrate_db.py sqlite:///./ax-local.db postgresql+psycopg://localhost/ax_hub` (대상이 비어 있어야 하며, 비우고 다시 옮기려면 `--replace`)
- 백업: 서버가 켜져 있으면 하루 한 번 `backend/backups/`에 사본을 만들고 최근 7개를 보관합니다. SQLite는 파일 복사, PostgreSQL은 `pg_dump`입니다. 위치와 보관 수는 `AX_BACKUP_DIR`, `AX_BACKUP_KEEP`으로 바꿉니다.
- PostgreSQL에서 테스트: `AX_TEST_DATABASE_URL=postgresql+psycopg://localhost/ax_hub_test .venv/bin/python -m pytest -q`

## 문서

문서는 `docs/` 폴더에 모여 있습니다. 이 파일(README.md)과 작업 규칙(AGENTS.md)만 맨 위 폴더에 둡니다.

- [docs/DEPLOY.md](docs/DEPLOY.md) — 다른 서버에 띄우는 순서
- [docs/HANDOFF.md](docs/HANDOFF.md) — 지금까지의 작업 내용과 결정 배경, 현재 상태, 운영 서버 이전 계획
- [docs/phase-1.md](docs/phase-1.md) — 처음 설계(데이터 모델 등)
- [docs/verification.md](docs/verification.md) — 처음 단계의 로컬 검증 기록
- [docs/design-qa.md](docs/design-qa.md) — 이전 디자인 점검 기록

