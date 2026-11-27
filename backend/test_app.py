import json
import os
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

import app as module

ORIGIN = {"Origin": "http://localhost:8080"}
PASSWORD = "test-password-only"


@pytest.fixture(autouse=True)
def no_real_summaries(monkeypatch):
    # Summaries are written by a model. No test may call it by accident.
    def refuse(text):
        raise AssertionError("a test tried to write a survey summary with the real model")
    monkeypatch.setattr(module, "write_survey_summary", refuse)


@pytest.fixture(autouse=True)
def no_real_clickup_folders(monkeypatch):
    # The local .env names real ClickUp folders. No test may write to them.
    for key in ("AX_CLICKUP_WORKSPACE", "AX_CLICKUP_PLAN_FOLDER", "AX_CLICKUP_PROTOTYPE_FOLDER", "AX_CLICKUP_TASKS_FOLDER",
                "AX_CLICKUP_INTERVIEW_PAGE", "AX_CLICKUP_RESPONSE_PAGE", "AX_CLICKUP_MEETING_PAGE", "AX_MEETING_FOLDER", "AX_MEETING_TOKEN", "AX_SURVEY_EMAIL", "AX_GOOGLE_CLIENT_ID",
                "AX_GOOGLE_CLIENT_SECRET", "AX_GOOGLE_SHEET_ID", "AX_GOOGLE_SHEET_TAB", "AX_GOOGLE_REFRESH_TOKEN", "AX_SURVEY_AUTO", "AX_WORKSPACE_NAME", "AX_GOOGLE_SURVEY",
                "AX_TRANSCRIBE", "AX_TRANSCRIBE_HELPER_KEY"):
        monkeypatch.delenv(key, raising=False)


@pytest.fixture
def client(tmp_path, monkeypatch):
    # AX_TEST_DATABASE_URL runs the same tests on another database, such as the PostgreSQL the server will use.
    other = os.environ.get("AX_TEST_DATABASE_URL")
    engine = create_engine(other or f"sqlite:///{tmp_path / 'test.db'}")
    if other:
        module.Base.metadata.drop_all(engine)
    monkeypatch.setattr(module, "engine", engine)
    monkeypatch.setenv("APP_ORIGIN", ORIGIN["Origin"])
    monkeypatch.setenv("COOKIE_SECURE", "false")
    with TestClient(module.app) as test:
        with Session(engine) as db:
            module.provision(db, "조직 A", "a@example.test", PASSWORD)
            module.provision(db, "조직 B", "b@example.test", PASSWORD)
        yield test
    engine.dispose()


def login(client, who="a", password=PASSWORD):
    return client.post("/api/auth/login", json={"email": f"{who}@example.test", "password": password}, headers=ORIGIN)


def test_auth_lifecycle(client):
    assert client.get("/api/health").json() == {"status": "ok", "busy": False}
    assert client.get("/api/projects").status_code == 401
    assert login(client, password="wrong").status_code == 401
    response = login(client)
    assert response.status_code == 200
    assert "httponly" in response.headers["set-cookie"].lower()
    assert client.get("/api/auth/me").json()["organization"] == "조직 A"
    old_token = client.cookies[module.COOKIE]
    assert client.post("/api/auth/logout", headers=ORIGIN).status_code == 200
    assert client.get("/api/auth/me", headers={"Cookie": f"{module.COOKIE}={old_token}"}).status_code == 401


def test_project_isolation_and_stage(client):
    login(client)
    body = {"name": "업무 개선", "description": "검증용"}
    assert client.post("/api/projects", json=body, headers={"Origin": "https://wrong.test"}).status_code == 403
    assert client.post("/api/projects", json={**body, "stage": "invalid"}, headers=ORIGIN).status_code == 422
    created = client.post("/api/projects", json=body, headers=ORIGIN)
    assert created.status_code == 201
    original = created.json()
    path = "/api/projects/" + original["id"]
    assert original["stage"] == "intake"
    assert client.get(path).json() == original
    assert client.put(path, json={**body, "stage": "planning"}, headers=ORIGIN).status_code == 200
    assert client.get("/api/projects").json()[0]["stage"] == "planning"

    login(client, "b")
    assert client.get("/api/projects").json() == []
    assert client.get(path).status_code == 404
    assert client.put(path, json={**body, "stage": "completed"}, headers=ORIGIN).status_code == 404
    assert client.delete(path, headers=ORIGIN).status_code == 404

    login(client)
    assert client.get(path).json()["stage"] == "planning"


def test_dashboard_keeps_project_metadata_and_development_tasks(client):
    login(client)
    created = client.post("/api/projects", json={
        "name": "개발 현황", "priority": "high", "due_date": "2026-11-14", "next_action": "연동 확인",
    }, headers=ORIGIN).json()
    path = "/api/projects/" + created["id"]
    tasks_path = path + "/development-tasks"
    task = {"title": "SSO 권한 연동", "status": "blocked", "owner": "인프라", "next_action": "테스트 계정 발급 대기", "priority": "high"}
    response = client.post(tasks_path, json=task, headers=ORIGIN)
    assert response.status_code == 201
    assert response.json()["progress_stage"] == "development"
    task_id = response.json()["development_tasks"][0]["id"]

    login(client, "b")
    assert client.put(tasks_path + "/" + task_id, json=task, headers=ORIGIN).status_code == 404
    login(client)
    assert client.put(path, json={"name": "이름 변경", "stage": "development"}, headers=ORIGIN).status_code == 200
    updated = client.put(tasks_path + "/" + task_id, json={**task, "status": "done", "priority": "low"}, headers=ORIGIN)
    assert updated.status_code == 200
    listed = client.get("/api/projects").json()[0]
    assert (listed["priority"], listed["due_date"], listed["next_action"]) == ("high", "2026-11-14", "연동 확인")
    assert listed["development_tasks"] == [{**task, "status": "done", "id": task_id, "priority": "low"}]


def test_session_expiry(client, monkeypatch):
    login(client)
    with Session(module.engine) as db:
        session = db.get(module.LoginSession, module.digest(client.cookies[module.COOKIE]))
        session.expires = 1
        db.commit()
    assert client.get("/api/auth/me").status_code == 401


def test_local_workspace_without_login(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path / 'local.db'}")
    monkeypatch.setattr(module, "engine", engine)
    monkeypatch.setattr(module, "LOCAL", True)
    monkeypatch.setenv("APP_ORIGIN", ORIGIN["Origin"])
    with TestClient(module.app) as client:
        assert client.get("/api/auth/me").json()["local"] is True
        assert client.get("/api/projects").json() == []
        assert client.post("/api/projects", json={"name": "로컬 작업"}).status_code == 403
        assert client.post("/api/projects", json={"name": "로컬 작업"}, headers=ORIGIN).status_code == 201
        assert client.get("/api/projects").json()[0]["name"] == "로컬 작업"
    engine.dispose()


def test_project_attachments(client):
    login(client)
    project = client.post("/api/projects", json={"name": "첨부 확인"}, headers=ORIGIN).json()
    path = f"/api/projects/{project['id']}/attachments"
    samples = [
        ("survey", "설문.csv", "질문,응답".encode()),
        ("audio", "interview.wav", b"RIFF"),
        ("transcript", "전사.txt", "인터뷰 원문".encode()),
    ]
    links = []
    for kind, filename, content in samples:
        result = client.post(path, params={"kind": kind, "filename": filename},
                             content=content, headers=ORIGIN)
        assert result.status_code == 201
        assert result.json()["filename"] == filename
        link = f"{path}/{result.json()['id']}"
        downloaded = client.get(link)
        assert downloaded.content == content
        assert downloaded.headers["content-disposition"].startswith("attachment;")
        links.append(link)
    assert len(client.get(path).json()) == 3
    assert client.post(path, params={"kind": "transcript", "filename": "wrong.pdf"},
                       content=b"test", headers=ORIGIN).status_code == 415
    login(client, "b")
    assert client.get(path).status_code == 404
    assert client.get(links[0]).status_code == 404
    assert client.post(path, params={"kind": "transcript", "filename": "hidden.txt"},
                       content=b"test", headers=ORIGIN).status_code == 404


def test_agent_sequence_and_approval(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path / 'agents.db'}")
    monkeypatch.setattr(module, "engine", engine)
    monkeypatch.setattr(module, "LOCAL", True)
    monkeypatch.setenv("AX_CODEX_ENABLED", "true")
    monkeypatch.setenv("APP_ORIGIN", ORIGIN["Origin"])
    prompts = []
    runner_options = []
    monkeypatch.setattr(module, "run_codex", lambda prompt, **kwargs: (
        prompts.append(prompt) or runner_options.append(kwargs) or "테스트 산출물",
        module.parse_token_usage('{"type":"turn.completed","usage":{"input_tokens":25,"cached_input_tokens":10,"output_tokens":5}}'),
    ))
    with TestClient(module.app) as client:
        project = client.post("/api/projects", json={"name": "워크플로우"}, headers=ORIGIN).json()
        path = f"/api/projects/{project['id']}"
        agents = path + "/agents"
        with Session(engine) as db:
            db.add(module.AgentState(project_id=project["id"], stage="1", instructions=(
                "설문과 전사본을 함께 분석해 현재 업무 흐름, 문제점과 요구사항을 정리하세요. "
                "원문 근거, 추정, 미확인 정보를 구분하세요."
            )))
            db.add(module.AgentState(project_id=project["id"], stage="2",
                                     instructions=module.LEGACY_AGENT_INSTRUCTIONS["2"]))
            db.commit()
        initial_agents = client.get(agents).json()
        for stage in ("1", "2"):
            assert initial_agents[stage]["instructions"] == module.AGENT_INSTRUCTIONS[stage]
        assert client.post(agents + "/1/run", headers=ORIGIN).status_code == 422
        for kind in ("survey", "transcript"):
            assert client.post(path + "/attachments", params={"kind": kind, "filename": kind + ".txt"},
                               content=f"{kind} 원문".encode(), headers=ORIGIN).status_code == 201
        assert client.put(agents + "/1", json={"instructions": "별도 실행 지침"}, headers=ORIGIN).status_code == 200
        for stage in ("1", "2", "3"):
            body = {"comparison_evidence": "제품 A의 승인 화면 관찰 기록"} if stage == "2" else None
            assert client.post(f"{agents}/{stage}/run", json=body, headers=ORIGIN).status_code == 200
            if stage == "1":
                # A new project has "과제 선정" after the analysis: nothing runs past it until someone says "진행".
                assert client.post(f"{agents}/2/run", json={}, headers=ORIGIN).status_code == 409
                assert client.post(path + "/selection", json={"choice": "go"}, headers=ORIGIN).status_code == 200
        assert all(value in prompts[0] for value in ("별도 실행 지침", "survey 원문", "transcript 원문"))
        assert "research-synthesis" in prompts[0]
        assert "테스트 산출물" in prompts[1]
        assert module.AGENT_INSTRUCTIONS["2"] in prompts[1]
        assert all(value in prompts[1] for value in ("product-teardown", "competitive-brief",
                   "competitive-analysis-process", "제품 A의 승인 화면 관찰 기록"))
        assert client.post(agents + "/r/run", headers=ORIGIN).status_code == 200
        assert "Viral Recipe" in prompts[-1]
        assert client.get(agents).json()["r"]["output"]
        assert client.post(agents + "/4/run", headers=ORIGIN).status_code == 409
        assert client.post(agents + "/p/run", headers=ORIGIN).status_code == 409
        assert client.post(agents + "/approve", headers=ORIGIN).json()["approved"]
        assert client.post(agents + "/4/run", headers=ORIGIN).status_code == 200
        assert "user-story-splitting" in prompts[-1]
        assert client.post(agents + "/p/run", headers=ORIGIN).status_code == 502
        assert client.put(agents + "/p", json={"instructions": "시안을 작성하세요.", "skills": "# apple-design\n주 행동을 분명히 표시하세요."},
                          headers=ORIGIN).status_code == 200
        with monkeypatch.context() as runner:
            def generate_preview(prompt, *, output_schema, **kwargs):
                prompts.append(prompt)
                if output_schema["title"] == "PrototypePlan":
                    assert client.get(path + "/prototype-progress").json()["phase"] == "planning"
                    return ('{"screens":[{"title":"요청 목록","layout":"detail","purpose":"접수 확인",'
                            '"evidence":"승인 기획서","primary_action":"요청 확인"}]}', None)
                assert client.get(path + "/prototype-progress").json()["phase"] == "rendering"
                return ('{"workspace_name":"요청 센터","visual_direction":"operations",'
                        '"screens":[{"title":"요청 목록","description":"요청 확인","sections":["접수된 요청"]}]}', None)

            runner.setattr(module, "run_codex", generate_preview)
            preview = client.post(agents + "/p/run", headers=ORIGIN)
            assert preview.status_code == 200
            prototype = module.Prototype.model_validate_json(preview.json()["output"])
            assert prototype.screens[0].title == "요청 목록"
            assert prototype.workspace_name == "요청 센터" and prototype.visual_direction == "operations"
            assert "# apple-design" in prompts[-1] and "visual_direction" in prompts[-1]
            # the draft follows the team design standard: its rules are asked for, its colours are not chosen by the model
            assert "aie-design: 팀 디자인 기준(AIE)" in prompts[-1] and "상태 열은 표의 마지막 열" in prompts[-1]
            assert "visual_direction은 null로 두세요" in prompts[-1]
            assert "확정된 화면 설계안" in prompts[-1]
            assert '"design_plan"' in preview.json()["output"]
            assert client.get(path + "/prototype-progress").json()["phase"] is None
            review = client.post(path + "/prototype-review", headers=ORIGIN)
            assert review.status_code == 200
            shared = client.get("/api/prototype-reviews/" + review.json()["token"]).json()
            assert '"design_plan"' not in shared["output"]

        assert client.post(agents + "/1/run", headers=ORIGIN).status_code == 200
        state = client.get(agents).json()
        assert state["1"]["instructions"] == "별도 실행 지침"
        assert not state["3"]["approved"] and not state["4"]["output"]
        assert not state["r"]["output"]
        assert not state["p"]["output"]
        usage = client.get(path + "/agent-usage").json()
        assert usage["1"] == {
            "runs": 2,
            "latest": {"input_tokens": 25, "cached_input_tokens": 10, "output_tokens": 5},
            "total": {"input_tokens": 50, "cached_input_tokens": 20, "output_tokens": 10},
        }
        everything = client.get("/api/agent-usage").json()
        assert everything["projects"] == 1 and everything["runs"] == sum(stage["runs"] for stage in usage.values())
        assert everything["total"] == {key: sum(stage["total"][key] for stage in usage.values())
                                       for key in ("input_tokens", "cached_input_tokens", "output_tokens")}
        assert usage["4"]["runs"] == 1

        interview = client.post("/api/projects", json={"name": "인터뷰만 등록"}, headers=ORIGIN).json()
        interview_path = f"/api/projects/{interview['id']}"
        assert client.post(interview_path + "/attachments",
                           params={"kind": "transcript", "filename": "대면인터뷰.txt"},
                           content="월말마다 승인 요청이 누락됩니다.".encode(), headers=ORIGIN).status_code == 201
        assert client.post(interview_path + "/agents/1/run", headers=ORIGIN).status_code == 200
        assert "대면인터뷰.txt" in prompts[-1]
        assert "월말마다 승인 요청이 누락됩니다." in prompts[-1]
        assert '"type": "survey"' not in prompts[-1]

        workflow_path = interview_path + "/workflow"
        definition = client.get(workflow_path).json()
        assert {"source": "approve", "target": "4"} in definition["links"]
        assert {"source": "approve", "target": "p"} in definition["links"]
        definition["positions"]["1"] = {"x": 300, "y": 125}
        assert client.put(workflow_path, json=definition, headers=ORIGIN).status_code == 200
        assert client.get(interview_path + "/agents").json()["1"]["output"]
        assert client.get(workflow_path).json() == definition

        assert client.post(interview_path + "/attachments",
                           params={"kind": "survey", "filename": "설문.txt"},
                           content="연결하지 않은 설문".encode(), headers=ORIGIN).status_code == 201
        definition["links"] = [{"source": "interview", "target": "1"}, {"source": "1", "target": "3"}]
        assert client.put(workflow_path, json=definition, headers=ORIGIN).status_code == 200
        assert not client.get(interview_path + "/agents").json()["1"]["output"]
        assert client.post(interview_path + "/agents/1/run", headers=ORIGIN).status_code == 200
        assert "연결하지 않은 설문" not in prompts[-1]
        assert client.post(interview_path + "/agents/3/run", headers=ORIGIN).status_code == 200
        assert client.post(interview_path + "/agents/2/run", headers=ORIGIN).status_code == 200
        assert '"agent": "1"' not in prompts[-1]

        extraction_project = client.post("/api/projects", json={"name": "추출 결과만 분석"}, headers=ORIGIN).json()
        extraction_path = f"/api/projects/{extraction_project['id']}"
        extraction_graph = client.get(extraction_path + "/workflow").json()
        extraction_graph["links"] = [{"source": "5", "target": "1", "sourceHandle": "right",
                                      "targetHandle": "left", "bendX": 12, "bendY": 18},
                                     {"source": "interview", "target": "2"}]
        stored_graph = client.put(extraction_path + "/workflow", json=extraction_graph, headers=ORIGIN)
        assert stored_graph.status_code == 200
        assert client.post(extraction_path + "/agents/1/run", headers=ORIGIN).status_code == 409
        with Session(engine) as db:
            db.add(module.AgentState(project_id=extraction_project["id"], stage="5",
                                     instructions="답변 추출", output="추출된 실제 인터뷰 답변"))
            db.commit()
        assert client.post(extraction_path + "/agents/1/run", headers=ORIGIN).status_code == 200
        assert "추출된 실제 인터뷰 답변" in prompts[-1]
        assert client.post(extraction_path + "/attachments",
                           params={"kind": "transcript", "filename": "직접 연결.txt"},
                           content="직접 연결한 전사 내용".encode(), headers=ORIGIN).status_code == 201
        assert client.post(extraction_path + "/agents/2/run", headers=ORIGIN).status_code == 200
        assert "직접 연결한 전사 내용" in prompts[-1]
        assert client.get(extraction_path + "/workflow").json() == stored_graph.json()

        definition["custom_agents"] = [
            {"id": "a", "name": "비용 산정", "instructions": "연결된 기획서에서 비용을 산정하세요."},
            {"id": "b", "name": "비용 검토", "instructions": "비용 산정 근거를 검토하세요."},
        ]
        definition["links"] += [{"source": "3", "target": "a"}, {"source": "a", "target": "b"}]
        assert client.put(workflow_path, json=definition, headers=ORIGIN).status_code == 200
        assert client.get(interview_path + "/agents").json()["3"]["output"]
        assert client.post(interview_path + "/agents/b/run", headers=ORIGIN).status_code == 409
        assert client.post(interview_path + "/agents/a/run", headers=ORIGIN).status_code == 200
        assert "연결된 기획서에서 비용을 산정하세요." in prompts[-1]
        assert '"agent": "3"' in prompts[-1]
        monkeypatch.setenv("AX_AGENT_MCP_ENDPOINTS", '{"catalog":"https://mcp.example.test"}')
        monkeypatch.setenv("AX_AGENT_A2A_ENDPOINTS", '{"reviewer":"https://a2a.example.test"}')
        monkeypatch.setattr(module, "request_a2a_result", lambda name, url, instructions, inputs:
                            {"agent": name, "text": "외부 검토 근거"})
        settings = {"instructions": "비용 항목을 정리하세요.", "model": "gpt-6.1-sol",
                    "skills": "가정과 계산식을 표에 표시하세요.", "extra_prompt": "추가 제약",
                    "mcp": ["catalog"], "a2a": ["reviewer"]}
        assert client.put(interview_path + "/agents/a", json=settings, headers=ORIGIN).status_code == 200
        saved_settings = client.get(interview_path + "/agents").json()["a"]
        assert all(saved_settings[key] == value for key, value in settings.items())
        assert client.post(interview_path + "/agents/a/run", headers=ORIGIN).status_code == 200
        assert settings["skills"] in prompts[-1]
        assert runner_options[-1]["model"] == settings["model"]
        assert runner_options[-1]["mcp_servers"] == {"catalog": "https://mcp.example.test"}
        assert "추가 제약" in prompts[-1] and "외부 검토 근거" in prompts[-1]
        assert client.put(interview_path + "/agents/a", json={**settings, "mcp": ["unknown"]},
                          headers=ORIGIN).status_code == 422
        assert client.post(interview_path + "/agents/b/run", headers=ORIGIN).status_code == 200
        assert '"agent": "a"' in prompts[-1]
        assert client.get(interview_path + "/agents").json()["b"]["output"]
        definition["links"].append({"source": "b", "target": "a"})
        assert client.put(workflow_path, json=definition, headers=ORIGIN).status_code == 422
        definition["links"].pop()

        definition["links"].append({"source": "3", "target": "1"})
        assert client.put(workflow_path, json=definition, headers=ORIGIN).status_code == 422
    engine.dispose()


def test_openwhispr_saves_transcript_in_project(client, monkeypatch):
    from pathlib import Path
    monkeypatch.setattr(module, "LOCAL", True)
    monkeypatch.setattr(module.shutil, "which", lambda _name: "/mock/openwhispr")

    def transcribe(command, **kwargs):
        assert command[1] == "transcribe" and "--local" in command
        assert Path(command[2]).read_bytes() == b"sample recording"
        return SimpleNamespace(returncode=0, stdout="합성 전사 결과", stderr="")

    monkeypatch.setattr(module.subprocess, "run", transcribe)
    with Session(module.engine) as db:  # the local workspace the server creates when it starts
        db.add(module.Organization(id=module.LOCAL_ORG_ID, name="로컬 작업 공간"))
        db.commit()
    project = client.post("/api/projects", json={"name": "녹음 테스트"}, headers=ORIGIN).json()
    path = f"/api/projects/{project['id']}/attachments"
    audio = client.post(path, params={"kind": "audio", "filename": "interview.mp4"},
                        content=b"sample recording", headers=ORIGIN).json()
    transcript = client.post(f"{path}/{audio['id']}/transcribe", headers=ORIGIN)
    assert transcript.status_code == 201
    assert transcript.json()["kind"] == "transcript"
    assert client.get(f"{path}/{transcript.json()['id']}").content.decode() == "합성 전사 결과"


def test_a_recording_kept_on_disk_is_sent_to_the_app_itself(client, monkeypatch, tmp_path):
    """A live recording can run past an hour, longer than the command line tool waits."""
    monkeypatch.setattr(module, "LOCAL", True)
    monkeypatch.setenv("AX_RECORDINGS_DIR", str(tmp_path))
    monkeypatch.setattr(module, "openwhispr_executable", lambda: "openwhispr")
    monkeypatch.setattr(module.subprocess, "run", lambda *args, **kwargs: pytest.fail("the tool was used"))
    monkeypatch.setattr(module, "bridge_transcribe", lambda audio: audio.read_bytes().decode() + " 전사")
    with Session(module.engine) as db:
        db.add(module.Organization(id=module.LOCAL_ORG_ID, name="로컬 작업 공간"))
        db.commit()
    project = client.post("/api/projects", json={"name": "긴 녹음"}, headers=ORIGIN).json()
    recording = f"/api/projects/{project['id']}/recordings/{module.uid()}"
    assert client.put(recording, params={"offset": 0}, content=b"long", headers=ORIGIN).status_code == 200
    audio = client.post(recording + "/finish", params={"filename": "인터뷰-1.mp4", "interview_round": 1},
                        headers=ORIGIN).json()
    path = f"/api/projects/{project['id']}/attachments"
    transcript = client.post(f"{path}/{audio['id']}/transcribe", headers=ORIGIN)
    assert transcript.status_code == 201
    assert client.get(f"{path}/{transcript.json()['id']}").content.decode() == "long 전사"


def queued_recording(client, monkeypatch, tmp_path, engines):
    monkeypatch.setattr(module, "LOCAL", True)
    monkeypatch.setenv("AX_RECORDINGS_DIR", str(tmp_path))
    monkeypatch.setenv("AX_TRANSCRIBE", engines)
    monkeypatch.setenv("AX_TRANSCRIBE_HELPER_KEY", "helper-key-for-tests-only")
    monkeypatch.setattr(module, "bridge_transcribe", lambda audio: pytest.fail("the server used OpenWhispr"))
    with Session(module.engine) as db:
        db.add(module.Organization(id=module.LOCAL_ORG_ID, name="로컬 작업 공간"))
        db.commit()
    project = client.post("/api/projects", json={"name": "대기열 녹음"}, headers=ORIGIN).json()
    recording = f"/api/projects/{project['id']}/recordings/{module.uid()}"
    assert client.put(recording, params={"offset": 0}, content=b"interview audio", headers=ORIGIN).status_code == 200
    audio = client.post(recording + "/finish", params={"filename": "인터뷰-1.webm", "interview_round": 1},
                        headers=ORIGIN).json()
    return f"/api/projects/{project['id']}/attachments", audio


HELPER = {"Authorization": "Bearer helper-key-for-tests-only"}


def test_a_mac_helper_takes_a_waiting_recording_and_sends_its_text(client, monkeypatch, tmp_path):
    path, audio = queued_recording(client, monkeypatch, tmp_path, "helper")
    assert client.get("/api/transcription/readiness").json()["queue"] is True
    queued = client.post(f"{path}/{audio['id']}/transcribe", headers=ORIGIN)
    assert queued.status_code == 202 and queued.json()["transcription"]["state"] == "waiting"
    assert client.post("/api/transcription/helper/next").status_code == 401
    assert client.post("/api/transcription/helper/next", headers={"Authorization": "Bearer wrong"}).status_code == 401
    job = client.post("/api/transcription/helper/next", headers=HELPER).json()["job"]
    assert job["id"] == audio["id"]
    assert client.post("/api/transcription/helper/next", headers=HELPER).json()["job"] is None
    listed = next(item for item in client.get(path).json() if item["id"] == audio["id"])
    assert listed["transcription"] == {"state": "working", "worker": "helper", "error": None}
    assert client.get(f"/api/transcription/helper/jobs/{job['id']}/audio", headers=HELPER).content == b"interview audio"
    assert client.delete(f"{path}/{audio['id']}", headers=ORIGIN).status_code == 409
    sent = client.post(f"/api/transcription/helper/jobs/{job['id']}/text", content="맥북에서 받아 적은 인터뷰".encode(),
                       headers=HELPER)
    assert sent.status_code == 200
    listed = next(item for item in client.get(path).json() if item["id"] == audio["id"])
    assert listed["transcription"] is None and listed["transcript_id"]
    assert client.get(f"{path}/{listed['transcript_id']}").content.decode() == "맥북에서 받아 적은 인터뷰"
    assert client.post(f"{path}/{audio['id']}/transcribe", headers=ORIGIN).json()["kind"] == "transcript"


def test_a_failed_helper_job_can_be_tried_again(client, monkeypatch, tmp_path):
    path, audio = queued_recording(client, monkeypatch, tmp_path, "helper")
    client.post(f"{path}/{audio['id']}/transcribe", headers=ORIGIN)
    job = client.post("/api/transcription/helper/next", headers=HELPER).json()["job"]
    client.post(f"/api/transcription/helper/jobs/{job['id']}/fail", json={"message": "모델 없음"}, headers=HELPER)
    listed = next(item for item in client.get(path).json() if item["id"] == audio["id"])
    assert listed["transcription"]["state"] == "failed" and "모델 없음" in listed["transcription"]["error"]
    again = client.post(f"{path}/{audio['id']}/transcribe", headers=ORIGIN)
    assert again.status_code == 202 and again.json()["transcription"]["state"] == "waiting"


def test_helper_addresses_do_not_exist_without_helper_mode(client, monkeypatch, tmp_path):
    queued_recording(client, monkeypatch, tmp_path, "server")
    assert client.post("/api/transcription/helper/next", headers=HELPER).status_code == 404


def test_the_server_takes_a_recording_when_no_helper_is_on(client, monkeypatch, tmp_path):
    path, audio = queued_recording(client, monkeypatch, tmp_path, "helper,server")
    monkeypatch.setattr(module, "whisper_transcribe", lambda source: "서버가 받아 적은 인터뷰")
    client.post(f"{path}/{audio['id']}/transcribe", headers=ORIGIN)
    monkeypatch.setattr(module, "helper_seen", module.time.time())  # a helper is on: the server leaves it alone
    stop = module.Event()
    waits = []
    stop.wait = lambda seconds: (waits.append(seconds), stop.set())
    module.serve_transcriptions(stop)
    assert next(item for item in client.get(path).json() if item["id"] == audio["id"])["transcription"]["state"] == "waiting"
    monkeypatch.setattr(module, "helper_seen", 0.0)  # the Mac is off
    stop = module.Event()
    stop.wait = lambda seconds: stop.set()
    module.serve_transcriptions(stop)
    listed = next(item for item in client.get(path).json() if item["id"] == audio["id"])
    assert listed["transcript_id"] and listed["transcription"] is None
    assert client.get(f"{path}/{listed['transcript_id']}").content.decode() == "서버가 받아 적은 인터뷰"


def test_without_queue_settings_transcription_stays_with_openwhispr(client, monkeypatch):
    monkeypatch.setattr(module, "LOCAL", True)
    assert module.queue_engines() == set()
    assert client.post("/api/transcription/helper/next", headers=HELPER).status_code == 404


def test_a_long_recording_is_read_piece_by_piece(monkeypatch, tmp_path):
    """One piece stuck on a sentence, or silent, must not spoil the rest."""
    pieces = [tmp_path / name for name in ("part-000.mp4", "part-001.mp4", "part-002.mp4")]
    monkeypatch.setattr(module, "recording_parts", lambda audio, directory: pieces)

    def read(piece):
        if piece.name == "part-001.mp4":
            raise module.HTTPException(502, "빈 조각")
        return "처음 십 분입니다." if piece.name == "part-000.mp4" else "같은 말만 되풀이합니다. " * 40 + "끝났습니다."

    monkeypatch.setattr(module, "bridge_transcribe", read)
    text = module.transcribe_recording(tmp_path / "recording.mp4", tmp_path)
    assert text == "처음 십 분입니다.\n같은 말만 되풀이합니다. 같은 말만 되풀이합니다. 끝났습니다."


def test_places_in_the_sorted_view_are_kept_apart_from_the_free_layout(client):
    login(client)
    project = client.post("/api/projects", json={"name": "단계별 배치"}, headers=ORIGIN).json()
    path = f"/api/projects/{project['id']}/workflow"
    before = client.get(path).json()
    saved = client.patch(path + "/stage-positions", json={"1": {"x": 800, "y": 330}}, headers=ORIGIN)
    assert saved.status_code == 200 and saved.json() == {"1": {"x": 800, "y": 330}}
    after = client.get(path).json()
    assert after["stage_positions"] == {"1": {"x": 800, "y": 330}}
    assert after["positions"] == before["positions"] and after["links"] == before["links"]


def test_question_numbers_shown_without_the_skipped_q03():
    """Q03 was never in the program's survey. People see Q01, Q02, Q03 …; answers stay stored under Q04 and so on."""
    assert module.survey_shown_number("Q02") == "Q02"
    assert module.survey_shown_number("Q04") == "Q03"
    assert module.survey_shown_number("Q13-2") == "Q12-2"
    assert module.survey_shown_number("A01") == "A01"
    q04 = next(question for question in module.survey_questions() if question["id"] == "Q04")
    assert module.survey_question_label(q04).startswith("Q03. ")


def test_a_request_is_judged_after_the_survey_and_again_after_the_interview(client, monkeypatch):
    """Four things decide the order of the work. The survey speaks to three; whether it can be done waits for the interview."""
    login(client)
    project = client.post("/api/projects", json={"name": "운영관리팀 · 11/5 · 사옥 관리"}, headers=ORIGIN).json()
    path = f"/api/projects/{project['id']}"
    with Session(module.engine) as db:
        user = db.scalar(module.select(module.User).where(module.User.email == "a@example.test"))
    monkeypatch.setattr(module, "LOCAL_ORG_ID", user.org_id)
    monkeypatch.setattr(module, "LOCAL", True)
    monkeypatch.setenv("AX_CODEX_ENABLED", "true")
    asked = []
    first = ("## 과제 판단\n\n| 항목 | 값 | 근거 |\n|---|---|---|\n| 얼마나 큰가 | 4 | 주 1~4회, 한 번에 1~3시간 |\n"
             "| 지금 해야 하는가 | 확인 필요 | 희망 시기를 물어야 함 |\n| 다른 팀에도 쓰이는가 | 2 | 다른 부서 언급 없음 |\n"
             "| 요청 유형 | 흩어진 자료 모으기 |\n")
    second = first.replace("| 다른 팀에도", "| 할 수 있는가 | 3 | 자료가 세 곳에 흩어져 있음 |\n| 다른 팀에도").replace("확인 필요 | 희망 시기를 물어야 함", "5 | 이달 안에 필요")
    monkeypatch.setattr(module, "run_claude", lambda prompt, **options: (asked.append(prompt) or (second if "인터뷰 분석" in prompt else first), {}))
    assert client.post(path + "/survey-rating", headers=ORIGIN).status_code == 409  # nothing to judge from yet
    client.post(path + "/attachments", params={"kind": "survey", "filename": "응답.txt"},
                content="Q10. 그 업무를 얼마나 자주 하나요?: 주 1~4회 정도".encode(), headers=ORIGIN)
    rated = client.post(path + "/survey-rating", headers=ORIGIN)
    assert rated.status_code == 200 and "주 1~4회 정도" in asked[0] and "할 수 있는가" not in asked[0]
    assert (rated.json()["size"], rated.json()["timing"], rated.json()["feasible"], rated.json()["shared"]) == (4, 0, 0, 2)
    assert client.post(path + "/interview-rating", headers=ORIGIN).status_code == 409  # no analysis yet
    with Session(module.engine) as db:
        db.add(module.AgentState(project_id=project["id"], stage="1", instructions="", output="## 분석\n자료가 세 곳에 흩어져 있다."))
        db.commit()
    # an analysis made from the survey alone is not judged "after the interview"
    assert client.post(path + "/interview-rating", headers=ORIGIN).status_code == 409 and module.rate_interview(project["id"]) is None
    assert client.post(path + "/attachments", params={"kind": "transcript", "filename": "대면인터뷰.txt"}, content="자료가 세 곳에 있다고 했다.".encode(), headers=ORIGIN).status_code == 201
    again = client.post(path + "/interview-rating", headers=ORIGIN)
    assert again.status_code == 200 and "할 수 있는가" in asked[-2] and "자료가 세 곳" in asked[-2]
    assert "번호를 그대로" in asked[-1] and "3-1: 필요한 자료가 이미 있고 받을 수 있는지" in asked[-1]  # then what the interview settled
    evidence = client.get(path + "/judgment-evidence").json()
    often = evidence["criteria"][0]["details"][1]["answers"][0]  # what was answered to "얼마나 자주 하는지"
    assert evidence["has_survey"] and often["answer"] == "주 1~4회 정도" and often["number"] == "Q09"
    assert evidence["criteria"][0]["details"][0]["answers"][0]["answer"] == ""  # not answered
    listed = next(item for item in client.get("/api/projects").json() if item["id"] == project["id"])
    assert listed["survey_rating"]["reasons"]["timing"] == "희망 시기를 물어야 함"
    assert (listed["interview_rating"]["timing"], listed["interview_rating"]["feasible"]) == (5, 3)
    # what the interview settled for each check is written beside the scores, and writing it leaves the scores alone
    assert listed["interview_rating"]["found"] is None and client.post(path + "/interview-findings", headers=ORIGIN).status_code == 502
    findings = "## 인터뷰에서 확인된 것\n\n| 번호 | 확인된 내용 |\n|---|---|\n| 3-1 | 자료는 세 곳에 엑셀로 있고 운영팀이 내줄 수 있다 |\n| 3-2 | 확인 안 됨 |\n| 9-9 | 없는 번호 |\n"
    monkeypatch.setattr(module, "run_claude", lambda prompt, **options: (findings if "번호를 그대로" in prompt else second, {}))
    filled = client.post(path + "/interview-findings", headers=ORIGIN).json()
    assert filled["found"] == {"feasible": {"필요한 자료가 이미 있고 받을 수 있는지": "자료는 세 곳에 엑셀로 있고 운영팀이 내줄 수 있다"}}
    assert (filled["timing"], filled["feasible"], filled["reasons"]["feasible"]) == (5, 3, "자료가 세 곳에 흩어져 있음")
    assert client.post(path + "/interview-rating", headers=ORIGIN).json()["found"] == filled["found"]  # a new judgment brings them along


def test_the_criteria_page_and_the_models_instructions_say_the_same(client):
    login(client)
    page = client.get("/api/judgment-criteria").json()
    assert [stage["full"] for stage in page["stages"]] == [15, 20]
    assert [(item["title"], item["survey"]) for item in page["criteria"]] == [
        ("얼마나 큰가", True), ("지금 해야 하는가", True), ("할 수 있는가", False), ("다른 팀에도 쓰이는가", True)]
    size = page["criteria"][0]
    assert size["details"][0]["questions"][0]["title"].startswith("그 업무를 한 번 처리하는 데")
    assert all(detail["questions"] for item in page["criteria"] for detail in item["details"])
    for item in page["criteria"]:  # every score on the page is in what the model is told
        assert all(row["text"] in module.INTERVIEW_RATING_PROMPT for row in item["scale"])
    assert "할 수 있는가" not in module.SURVEY_RATING_PROMPT


def test_a_judgment_node_keeps_only_where_it_was_put(client):
    """The canvas draws the two judgment nodes by itself. Where a person put one is saved, the links stay exactly as
    they were, and a judgment node can never be an end of a saved link."""
    login(client)
    path = "/api/projects/" + client.post("/api/projects", json={"name": "판단 노드"}, headers=ORIGIN).json()["id"]
    before = client.get(path + "/workflow").json()
    moved = {**before, "positions": {**before["positions"], "judge1": {"x": -260, "y": -110}, "judge2": {"x": 85, "y": -95}}}
    assert client.put(path + "/workflow", json=moved, headers=ORIGIN).status_code == 200
    after = client.get(path + "/workflow").json()
    assert after["links"] == before["links"]
    assert after["positions"]["judge1"] == {"x": -260, "y": -110} and after["positions"]["judge2"] == {"x": 85, "y": -95}
    tied = {**after, "links": [*after["links"], {"source": "1", "target": "judge2"}]}
    assert client.put(path + "/workflow", json=tied, headers=ORIGIN).status_code == 422
    assert client.get(path + "/workflow").json()["links"] == before["links"]


def test_ports_picked_in_the_sorted_view_are_kept_apart_from_the_links(client):
    """The ports a person picks for a line in the sorted view are saved for that view only: the links and their own ports
    stay as they were, a picked port must be a real side, and ports of a line that is gone are not kept."""
    login(client)
    path = "/api/projects/" + client.post("/api/projects", json={"name": "점에서 점으로"}, headers=ORIGIN).json()["id"]
    before = client.get(path + "/workflow").json()
    link = before["links"][0]
    key = link["source"] + "-" + link["target"]
    picked = {**before, "stage_handles": {key: {"sourceHandle": "bottom", "targetHandle": "top"}, "없는-선": {"sourceHandle": "left", "targetHandle": "right"}}}
    saved = client.put(path + "/workflow", json=picked, headers=ORIGIN)
    assert saved.status_code == 200 and saved.json()["stage_handles"] == {key: {"sourceHandle": "bottom", "targetHandle": "top"}}
    after = client.get(path + "/workflow").json()
    assert after["links"] == before["links"] and after["stage_handles"] == {key: {"sourceHandle": "bottom", "targetHandle": "top"}}
    wrong = {**after, "stage_handles": {key: {"sourceHandle": "middle", "targetHandle": "top"}}}
    assert client.put(path + "/workflow", json=wrong, headers=ORIGIN).status_code == 422
    # Taking the line away takes its ports with it.
    gone = {**after, "links": after["links"][1:]}
    assert client.put(path + "/workflow", json=gone, headers=ORIGIN).status_code == 200
    assert client.get(path + "/workflow").json().get("stage_handles") is None


def test_resetting_results_keeps_the_questionnaire_and_what_people_wrote(client):
    """결과 초기화 clears what the workflow made after the questionnaire in the working round, and asks for the 과제 선정
    decision again; the questionnaire, the canvas, the 1차 judgment and what people wrote stay."""
    login(client)
    project = client.post("/api/projects", json={"name": "다시 돌릴 과제"}, headers=ORIGIN).json()
    pid, path = project["id"], "/api/projects/" + project["id"]
    canvas = client.get(path + "/workflow").json()
    with Session(module.engine) as db:
        db.add(module.InterviewRound(project_id=pid, number=1, guide="## 질문지\n**1. [필수] 최근 사례**"))
        for stage, output, approved in (("0", "## 질문지", False), ("5", "추출", False), ("1", "분석", False), ("3", "기획서", True), ("p", "시안", False)):
            db.add(module.AgentState(project_id=pid, stage=stage, instructions="", output=output, approved=approved))
        db.add(module.InterviewRoundResult(project_id=pid, number=1, stage="1", output="분석"))
        db.add(module.InterviewRating(project_id=pid, digest="d", rating=json.dumps({"size": 4, "timing": 3, "feasible": 2, "shared": 1})))
        db.add(module.SurveyRating(project_id=pid, digest="s", rating=json.dumps({"size": 3, "timing": 3, "shared": 2})))
        db.add(module.JudgmentEdit(project_id=pid, stage="interview", axis="size", score=5, note="직접", by="사람", at=1.0))
        db.add(module.TaskDecision(project_id=pid, at=1.0, choice="go", reason="진행"))
        db.add(module.DevelopmentTask(id="t1", project_id=pid, title="T-01 화면 만들기", status="todo", owner="", next_action=""))
        db.add(module.DevelopmentTask(id="t2", project_id=pid, title="직접 넣은 일", status="doing", owner="", next_action=""))
        db.add(module.ProjectMemo(project_id=pid, body="메모", by="사람", at=1.0, updated=1.0))
        db.commit()
    assert client.post(path + "/workflow/reset-results").status_code == 403  # a write needs the page's own origin
    reset = client.post(path + "/workflow/reset-results", headers=ORIGIN)
    assert reset.status_code == 200 and reset.json()["tasks"] == 1
    with Session(module.engine) as db:
        states = {state.stage: (state.output, state.approved) for state in db.scalars(select(module.AgentState).where(module.AgentState.project_id == pid))}
        assert states["0"] == ("## 질문지", False) and all(states[stage] == ("", False) for stage in ("5", "1", "3", "p"))
        assert db.get(module.InterviewRound, (pid, 1)).guide.startswith("## 질문지")
        assert not db.scalars(select(module.InterviewRoundResult).where(module.InterviewRoundResult.project_id == pid)).all()
        assert db.get(module.InterviewRating, pid) is None and db.get(module.SurveyRating, pid) is not None
        assert db.scalars(select(module.JudgmentEdit).where(module.JudgmentEdit.project_id == pid)).all()
        assert module.standing_decision(db, pid) is None
        assert [task.title for task in db.scalars(select(module.DevelopmentTask).where(module.DevelopmentTask.project_id == pid))] == ["직접 넣은 일"]
        assert db.scalars(select(module.ProjectMemo).where(module.ProjectMemo.project_id == pid)).all()
    assert client.get(path + "/workflow").json() == canvas


def test_bends_made_in_the_sorted_view_are_kept_apart_from_the_links(client):
    """A line bent in the sorted view keeps that bend for that view only: the links' own bends stay as they were, a bend
    has to be within reach, and the bend of a line that is gone is not kept."""
    login(client)
    path = "/api/projects/" + client.post("/api/projects", json={"name": "휘어진 선"}, headers=ORIGIN).json()["id"]
    before = client.get(path + "/workflow").json()
    link = before["links"][0]
    key = link["source"] + "-" + link["target"]
    bent = {**before, "stage_bends": {key: {"x": 12.5, "y": -80}, "없는-선": {"x": 1, "y": 1}}}
    saved = client.put(path + "/workflow", json=bent, headers=ORIGIN)
    assert saved.status_code == 200 and saved.json()["stage_bends"] == {key: {"x": 12.5, "y": -80}}
    after = client.get(path + "/workflow").json()
    assert after["links"] == before["links"] and after["stage_bends"] == {key: {"x": 12.5, "y": -80}}
    # Moving nodes in the sorted view leaves the bends alone.
    assert client.patch(path + "/workflow/stage-positions", json={link["source"]: {"x": 10, "y": 20}}, headers=ORIGIN).status_code == 200
    assert client.get(path + "/workflow").json()["stage_bends"] == {key: {"x": 12.5, "y": -80}}
    assert client.put(path + "/workflow", json={**after, "stage_bends": {key: {"x": 20000, "y": 0}}}, headers=ORIGIN).status_code == 422
    # Taking the line away takes its bend with it.
    assert client.put(path + "/workflow", json={**after, "links": after["links"][1:]}, headers=ORIGIN).status_code == 200
    assert client.get(path + "/workflow").json().get("stage_bends") is None


def test_a_person_can_set_judgment_scores_over_the_ai(client):
    """Scores set by hand stand over the AI's, which is kept underneath; they can be taken back, and go with the project."""
    login(client)
    project = client.post("/api/projects", json={"name": "점수를 고칠 과제"}, headers=ORIGIN).json()
    path = "/api/projects/" + project["id"] + "/judgments"
    listed = lambda: next(item for item in client.get("/api/projects").json() if item["id"] == project["id"])
    assert listed()["survey_rating"] is None
    assert client.put(path + "/survey/size", json={"score": 4}).status_code == 403  # a write needs the page's own origin
    assert client.put(path + "/survey/feasible", json={"score": 3}, headers=ORIGIN).status_code == 422  # not judged from the survey
    assert client.put(path + "/survey/size", json={"score": 6}, headers=ORIGIN).status_code == 422
    # Where the AI has not judged yet, a person can.
    given = client.put(path + "/survey/size", json={"score": 4, "note": " 하루 여러 번 "}, headers=ORIGIN).json()
    assert given["survey_rating"]["size"] == 4 and given["survey_rating"]["reasons"]["size"] == "하루 여러 번"
    assert given["survey_rating"]["edited"]["size"]["ai"] is None and given["survey_rating"]["edited"]["size"]["by"]
    assert given["interview_rating"] is None
    # Over the AI's judgment, the AI's score and reason stay visible underneath.
    with Session(module.engine) as db:
        db.add(module.SurveyRating(project_id=project["id"], digest="t", rating=json.dumps({"size": 2, "timing": 3, "shared": 1, "reasons": {"size": "AI의 이유"}})))
        db.commit()
    rating = listed()["survey_rating"]
    assert (rating["size"], rating["timing"], rating["shared"]) == (4, 3, 1)
    assert rating["edited"]["size"]["ai"] == 2 and rating["edited"]["size"]["ai_reason"] == "AI의 이유" and list(rating["edited"]) == ["size"]
    # 2차 too, and 확인 필요 (0) is a score a person can give.
    second = client.put(path + "/interview/feasible", json={"score": 0}, headers=ORIGIN).json()["interview_rating"]
    assert second["feasible"] == 0 and second["edited"]["feasible"]["ai"] is None
    back = client.delete(path + "/survey/size", headers=ORIGIN).json()["survey_rating"]
    assert back["size"] == 2 and back["edited"] == {} and back["reasons"]["size"] == "AI의 이유"
    assert client.delete("/api/projects/" + project["id"], headers=ORIGIN).status_code in (200, 204)
    with Session(module.engine) as db:
        assert db.scalar(module.select(module.func.count()).select_from(module.JudgmentEdit).where(module.JudgmentEdit.project_id == project["id"])) == 0


def test_memos_on_a_request_are_kept_edited_and_removed(client):
    """Memos left on a request from the board: newest first, only for that request, and gone with the request."""
    login(client)
    project = client.post("/api/projects", json={"name": "메모를 남길 과제"}, headers=ORIGIN).json()
    other = client.post("/api/projects", json={"name": "다른 과제"}, headers=ORIGIN).json()
    path = "/api/projects/" + project["id"] + "/memos"
    assert client.get(path).json() == []
    assert client.post(path, json={"body": "적음"}).status_code == 403  # a write needs the page's own origin
    assert client.post(path, json={"body": "   "}, headers=ORIGIN).status_code == 422
    first = client.post(path, json={"body": "  인터뷰 때 빈도 확인  "}, headers=ORIGIN).json()
    assert [memo["body"] for memo in first] == ["인터뷰 때 빈도 확인"] and first[0]["by"]
    both = client.post(path, json={"body": "담당자와 다음 주 통화\n자료 받기", "author": "  김담당 "}, headers=ORIGIN).json()
    assert [memo["body"] for memo in both] == ["담당자와 다음 주 통화\n자료 받기", "인터뷰 때 빈도 확인"]
    # The writer's name as typed; left empty, the signed-in person or the workspace.
    assert both[0]["by"] == "김담당" and both[1]["by"] and both[1]["by"] != "김담당"
    assert client.put(path + "/" + str(both[0]["id"]), json={"body": "담당자와 다음 주 통화", "author": "이담당"}, headers=ORIGIN).json()[0]["by"] == "이담당"
    assert client.put(path + "/" + str(both[0]["id"]), json={"body": "담당자와 다음 주 통화\n자료 받기"}, headers=ORIGIN).json()[0]["by"] == "이담당"
    assert client.post(path, json={"body": "긴 이름", "author": "가" * 61}, headers=ORIGIN).status_code == 422
    edited = client.put(path + "/" + str(first[0]["id"]), json={"body": "인터뷰 때 빈도와 시간 확인"}, headers=ORIGIN).json()
    assert edited[1]["body"] == "인터뷰 때 빈도와 시간 확인" and edited[1]["updated"] >= edited[1]["at"]
    # A memo is reached only through its own request.
    assert client.put("/api/projects/" + other["id"] + "/memos/" + str(first[0]["id"]), json={"body": "남의 것"}, headers=ORIGIN).status_code == 404
    assert client.delete("/api/projects/" + other["id"] + "/memos/" + str(first[0]["id"]), headers=ORIGIN).status_code == 404
    left = client.delete(path + "/" + str(first[0]["id"]), headers=ORIGIN).json()
    assert [memo["body"] for memo in left] == ["담당자와 다음 주 통화\n자료 받기"]
    assert client.delete("/api/projects/" + project["id"], headers=ORIGIN).status_code in (200, 204)
    with Session(module.engine) as db:
        assert db.scalar(module.select(module.func.count()).select_from(module.ProjectMemo).where(module.ProjectMemo.project_id == project["id"])) == 0


def test_things_that_could_be_put_together_are_grouped_and_kept_to_the_list(client):
    login(client)
    # With nothing done with AI yet there is nothing to put together, and no model is asked.
    assert client.get("/api/ai-usage/merge").json() == {"state": "ready", "groups": [], "count": 0}
    rows = [{"team": "가팀", "name": "코드 리뷰 봇", "tool": "", "note": ""}, {"team": "나팀", "name": "자동화된 코드 리뷰", "tool": "", "note": ""},
            {"team": "다팀", "name": "로그 분석", "tool": "", "note": ""}]
    said = json.dumps({"groups": [
        {"title": "코드 리뷰 도우미", "items": [1, 2, 2, 9], "why": "둘 다 PR을 읽고 의견을 답니다.", "merged": "한 봇을 같이 씁니다.",
         "gains": ["중복 개발 없음", "기준 통일", "운영 한 곳", "넷째는 버림"], "checks": ["저장소 권한"]},
        {"title": "혼자인 묶음", "items": [3], "why": "", "merged": "", "gains": [], "checks": []},
        {"title": "이미 쓴 일", "items": [1, 3], "why": "", "merged": "", "gains": [], "checks": []}]})
    groups = module.merge_groups("앞말 " + said + " 뒷말", rows)
    # Unknown numbers and repeats are dropped, a thing sits in one group only, and a group needs two things.
    assert [group["title"] for group in groups] == ["코드 리뷰 도우미"]
    assert groups[0]["items"] == [{"team": "가팀", "name": "코드 리뷰 봇"}, {"team": "나팀", "name": "자동화된 코드 리뷰"}]
    assert len(groups[0]["gains"]) == 3 and groups[0]["checks"] == ["저장소 권한"]
    assert module.merge_groups("표가 아닌 답", rows) == []


def test_the_order_of_priority_set_by_hand_is_kept_for_everyone(client):
    """The board's order is saved for the organization, holds only its own requests once each, and can be cleared."""
    login(client)
    first, second = (client.post("/api/projects", json={"name": name}, headers=ORIGIN).json()["id"] for name in ("먼저 들어온 과제", "나중에 들어온 과제"))
    assert client.get("/api/board-order").json() == {"ids": []}
    kept = client.put("/api/board-order", json={"ids": [second, "남의-과제", first, second]}, headers=ORIGIN)
    assert kept.status_code == 200 and kept.json() == {"ids": [second, first]}
    assert client.get("/api/board-order").json() == {"ids": [second, first]}
    assert client.put("/api/board-order", json={"ids": []}, headers=ORIGIN).json() == {"ids": []}
    assert client.get("/api/board-order").json() == {"ids": []}


def test_ai_already_in_use_is_listed_by_division(client):
    """Teams that said what they use or plan show under their 본부; empty answers and copies do not."""
    login(client)
    answers = {"운영관리팀 · 11/5 · 사옥 관리": ("운영관리팀", "클로드로 계약관리 프로그램을 만들어 사용하고 있어요", ""),
               "운영관리팀 · 11/6 · 복사본": ("운영관리팀", "클로드로 계약관리 프로그램을 만들어 사용하고 있어요", ""),
               "UX그룹 · 11/12 · 경비": ("UX그룹", "없음", "경비 작성 자동화를 계획 중입니다"),
               "품질기술3팀 · 11/12 · 긴급지원": ("품질기술3팀", "없습니다", "")}
    for name, (team, using, planned) in answers.items():
        project = client.post("/api/projects", json={"name": name}, headers=ORIGIN).json()
        text = (f"타임스탬프: 2026. 11. 12\nQ02. 어느 부서 또는 팀에 소속되어 있나요?: {team}\n"
                f"Q05. 현재 평소 업무에서 AI 또는 자동화 도구를 어느 정도 활용하고 있나요?: 실제 업무에 사용하고 있어요.\n"
                f"Q06. AI 또는 자동화 도구를 업무에 사용하거나 시험해 본 사례와 적용한 시스템·도구, 현재 활용 상태, 실제 확인한 효과를 적어주세요.: {using}\n"
                f"Q06-1. 현재 추진 중이거나 계획 중인 AI·자동화 과제가 있다면 적어주세요.: {planned}\n")
        client.post(f"/api/projects/{project['id']}/attachments", params={"kind": "survey", "filename": "응답.txt"}, content=text.encode(), headers=ORIGIN)
    listed = {row["division"]: row["teams"] for row in client.get("/api/ai-usage").json()}
    assert set(listed) == {"경영관리본부", "DB기술본부"}  # 품질기술3팀 said nothing; UX그룹 sits under DB기술본부
    assert len(listed["경영관리본부"]) == 1 and listed["경영관리본부"][0]["using"].startswith("클로드로")
    assert listed["DB기술본부"][0]["using"] == "" and listed["DB기술본부"][0]["planned"].startswith("경비 작성")
    assert listed["경영관리본부"][0]["items"] == [] and listed["경영관리본부"][0]["pending"] is False  # the model is not asked here
    asked = listed["경영관리본부"][0]["asked"]
    assert [row["number"] for row in asked] == ["Q04", "Q05", "Q05-1"] and asked[1]["answer"].startswith("클로드로") and asked[1]["title"].startswith("AI 또는 자동화 도구를")
    table = "| 이름 | 상태 | 도구 | 설명 |\n|---|---|---|---|\n| 계약관리 프로그램 | 사용 중 | 클로드 | 계약을 관리합니다. |\n| 경비 작성 자동화 | 계획 중 | - | 내년 목표 |\n"
    assert module.extract_usage_items(table) == [
        {"name": "계약관리 프로그램", "state": "사용 중", "tool": "클로드", "note": "계약을 관리합니다."},
        {"name": "경비 작성 자동화", "state": "계획", "tool": "", "note": "내년 목표"}]


def test_recording_transcription_retry(client, monkeypatch):
    login(client)
    project = client.post("/api/projects", json={"name": "전사 검증"}, headers=ORIGIN).json()
    attachments = f"/api/projects/{project['id']}/attachments"
    audio = client.post(attachments, params={"kind": "audio", "filename": "recording.mp4"},
                        content=b"synthetic recording", headers=ORIGIN).json()
    path = f"{attachments}/{audio['id']}/transcribe"
    with Session(module.engine) as db:
        user = db.scalar(module.select(module.User).where(module.User.email == "a@example.test"))
    monkeypatch.setattr(module, "LOCAL_ORG_ID", user.org_id)
    monkeypatch.setattr(module, "LOCAL", True)
    monkeypatch.setattr(module, "openwhispr_executable", lambda: "openwhispr")
    results = iter([
        SimpleNamespace(returncode=1, stdout="", stderr="No local transcription model is selected."),
        SimpleNamespace(returncode=0, stdout="합성 전사본", stderr=""),
    ])
    monkeypatch.setattr(module.subprocess, "run", lambda *args, **kwargs: next(results))
    failure = client.post(path, headers=ORIGIN)
    assert failure.status_code == 503
    assert failure.json()["detail"] == module.OPENWHISPR_MODEL_REQUIRED
    assert client.get(attachments).json() == [audio]

    success = client.post(path, headers=ORIGIN)
    assert success.status_code == 201
    assert client.post(path, headers=ORIGIN).json() == success.json()
    files = client.get(attachments).json()
    assert len(files) == 2
    assert next(file for file in files if file["kind"] == "audio")["transcript_id"] == success.json()["id"]


def test_prototype_review_snapshot_and_permissions(client):
    import json

    login(client)
    project_id = client.post("/api/projects", json={"name": "시안 검토"}, headers=ORIGIN).json()["id"]
    share_path = f"/api/projects/{project_id}/prototype-review"
    first_output = json.dumps({"screens": [{"title": "원본", "sections": ["기능 A"]}]})
    with Session(module.engine) as db:
        db.add(module.AgentState(project_id=project_id, stage="p", instructions="test", output=first_output))
        db.commit()
    token = client.post(share_path, headers=ORIGIN).json()["token"]
    assert client.post(share_path, headers=ORIGIN).json()["token"] == token
    path = f"/api/prototype-reviews/{token}"
    with Session(module.engine) as db:
        db.get(module.AgentState, (project_id, "p")).output = first_output.replace("A", "B")
        db.commit()
    assert client.post(share_path, headers=ORIGIN).json()["token"] != token

    client.cookies.clear()
    assert client.get(path).json()["output"] == first_output
    assert not client.get(path).json()["canResolve"]
    message = {"anchor": "0:section-0@26,71", "author": "리뷰어", "body": "설명을 추가해 주세요."}
    assert client.post(path + "/comments", json={**message, "anchor": "0:section-5"}, headers=ORIGIN).status_code == 422
    comment = client.post(path + "/comments", json=message, headers=ORIGIN).json()
    assert comment["anchor"] == message["anchor"]
    assert client.post(path + "/comments", json={**message, "anchor": "0:screen@101,20"}, headers=ORIGIN).status_code == 422
    reply = client.post(path + "/comments", json={**message, "parent": comment["id"]}, headers=ORIGIN).json()
    assert reply["parent"] == comment["id"]
    resolve = path + "/comments/" + comment["id"] + "?resolved=true"
    assert client.patch(resolve, headers=ORIGIN).status_code == 401
    login(client, "b")
    assert client.patch(resolve, headers=ORIGIN).status_code == 404
    login(client)
    assert client.patch(resolve, headers=ORIGIN).json()["resolved"]
    assert client.get(path).json()["comments"][0]["resolved"]


def test_follow_up_guide_uses_previous_round(client, monkeypatch):
    monkeypatch.setattr(module, "LOCAL", True)
    monkeypatch.setenv("AX_CODEX_ENABLED", "true")
    with Session(module.engine) as db:
        db.add(module.Organization(id=module.LOCAL_ORG_ID, name="테스트"))
        db.commit()
    prompts = []

    def generate(prompt, **kwargs):
        prompts.append(prompt)
        return f"{len(prompts)}차 질문지", None

    monkeypatch.setattr(module, "run_codex", generate)
    project = client.post("/api/projects", json={"name": "회차 검증"}, headers=ORIGIN).json()
    path = f"/api/projects/{project['id']}"

    def upload(kind, content):
        response = client.post(path + "/attachments", params={"kind": kind, "filename": kind + ".txt"},
                               content=content.encode(), headers=ORIGIN)
        assert response.status_code == 201
        return response.json()

    upload("survey", "사전 응답: 보고서 수기 작성")
    assert client.post(path + "/agents/0/run", headers=ORIGIN).status_code == 200
    # the questionnaire is told what the request is judged by after the interview, so that it asks for it
    assert "판단 기준 확인 항목" in prompts[0] and "[할 수 있는가] 필요한 자료가 이미 있고 받을 수 있는지" in prompts[0]
    assert upload("transcript", "이전 회차 답변: 팀장이 승인")["interview_round"] == 1
    with Session(module.engine) as db:
        for stage, output in (("1", "기존 분석"), ("3", "기존 기획서"), ("p", "기존 시안")):
            db.add(module.AgentState(project_id=project["id"], stage=stage, instructions="테스트", output=output))
        db.commit()
    assert client.post(path + "/interview-rounds", headers=ORIGIN).json()["number"] == 2
    with Session(module.engine) as db:
        module.invalidate_results(db, project["id"], {"1", "3", "p"})
        db.commit()
    assert upload("transcript", "현재 회차 답변")["interview_round"] == 2
    assert client.post(path + "/agents/0/run", headers=ORIGIN).status_code == 200
    assert "팀장이 승인" in prompts[1] and "현재 회차 답변" not in prompts[1]
    assert "사전 응답" in prompts[1] and "1차 질문지" in prompts[1]
    assert all(output in prompts[1] for output in ("기존 분석", "기존 기획서", "기존 시안"))
    rounds = client.get(path + "/interview-rounds").json()
    assert [item["guide"] for item in rounds] == ["1차 질문지", "2차 질문지"]
    assert all("사전 응답" in item["survey"][0]["text"] for item in rounds)
    assert rounds[1]["references"] == [{"number": 1, "title": title}
                                        for title in ("인터뷰 분석", "기획서 작성", "화면 시안 생성")]
    assert client.post(path + "/agents/5/run", headers=ORIGIN).status_code == 200
    assert all(text in prompts[2] for text in ("1차 질문지", "팀장이 승인", "2차 질문지", "현재 회차 답변"))
    with Session(module.engine) as db:
        inputs = module.interview_extraction_inputs(db, project["id"])
        assert db.get(module.InterviewRoundResult, (project["id"], 2, "5")).output == "3차 질문지"
        assert [item["interview_round"] for item in inputs] == [1, 2]
        assert [item["transcripts"][0]["text"] for item in inputs] == ["이전 회차 답변: 팀장이 승인", "현재 회차 답변"]
    definition = client.get(path + "/workflow").json()
    feedback = {"source": "p", "target": "1", "sourceHandle": "left", "targetHandle": "bottom", "bendX": 15, "bendY": -10}
    response = client.put(path + "/workflow", json={**definition, "prototype_feedback": feedback}, headers=ORIGIN)
    assert response.status_code == 200
    reopened = client.get(path + "/workflow").json()
    assert reopened["links"] == definition["links"]
    assert reopened["prototype_feedback"] == feedback
    assert client.post(path + "/agents/1/run", headers=ORIGIN).status_code == 200
    assert "기존 시안" in prompts[-1]
    assert client.put(path + "/workflow", json={**reopened, "prototype_feedback": False}, headers=ORIGIN).status_code == 200
    assert client.post(path + "/agents/1/run", headers=ORIGIN).status_code == 200
    assert "기존 시안" not in prompts[-1]
    # The analysis reads earlier-round results only through a line. Without one it gets none of them.
    assert all(text not in prompts[-1] for text in ("기존 분석", "기존 기획서", "이전 회차 대비"))
    lined = {**reopened, "prototype_feedback": False, "links": [*reopened["links"], {"source": "prev", "target": "1"}]}
    assert client.put(path + "/workflow", json=lined, headers=ORIGIN).status_code == 200
    assert client.post(path + "/agents/1/run", headers=ORIGIN).status_code == 200
    assert all(text in prompts[-1] for text in ("기존 분석", "기존 기획서", "기존 시안", "이전 회차 대비"))
    assert prompts[-1].count("기존 분석") == 1  # once, through the line
    assert client.put(path + "/workflow", json={**reopened, "prototype_feedback": False}, headers=ORIGIN).status_code == 200
    assert {"source": "5", "target": "1"} not in definition["links"]
    definition["links"].append({"source": "5", "target": "1"})
    assert client.put(path + "/workflow", json=definition, headers=ORIGIN).status_code == 200
    assert client.post(path + "/agents/1/run", headers=ORIGIN).status_code == 200
    assert "interview_extraction" in prompts[-1] and "3차 질문지" in prompts[-1]




def test_survey_automation_retries_only_failed_delivery(client, monkeypatch):
    monkeypatch.setattr(module, "LOCAL", True)
    monkeypatch.setenv("AX_CODEX_ENABLED", "true")
    with Session(module.engine) as db:
        db.add(module.Organization(id=module.LOCAL_ORG_ID, name="자동화 테스트"))
        db.commit()
    project = client.post("/api/projects", json={"name": "자동화"}, headers=ORIGIN).json()
    project_id = project["id"]
    path = f"/api/projects/{project_id}/survey-automation"
    calls = []
    temporarily_busy = True

    def generate(prompt, **kwargs):
        assert "새 응답" in prompt and "이전 응답" not in prompt
        if temporarily_busy:
            raise module.HTTPException(409, "다른 작업이 진행 중입니다.")
        calls.append("generation")
        return "생성된 질문지", None

    def clickup(job, title):
        assert title == "운영관리팀 · 11/10"
        calls.append("clickup")
        if calls.count("clickup") == 1:
            raise ValueError("테스트 실패")
        return "https://app.clickup.com/t/test"

    monkeypatch.setattr(module, "run_codex", generate)
    monkeypatch.setattr(module, "deliver_interview_email", lambda job, title: calls.append("mail"))
    monkeypatch.setattr(module, "deliver_interview_clickup", clickup)
    with Session(module.engine) as db:
        db.add(module.SurveyAutomation(project_id=project_id, enabled=True,
                                       email="test@example.test", clickup_list="123"))
        db.commit()
    headers = ["타임스탬프", "프로젝트 코드", "응답", "부서명"]
    previous = [headers, ["1", "AX", "이전 응답"]]
    submitted = "2026. 11. 10 오후 11:30:29"
    current = previous + [[submitted, "AX", "새 응답", "운영관리팀"], ["3", "OTHER", "다른 프로젝트"]]
    stop = module.Event()
    workflow_path = f"/api/projects/{project_id}/workflow"
    original_workflow = client.get(workflow_path).json()
    module.sync_survey_rows(previous, {project_id: "AX"}, "sheet", "tab", stop)
    assert not calls
    module.sync_survey_rows(current, {project_id: "AX"}, "sheet", "tab", stop)
    assert len(client.get("/api/projects").json()) == 1
    temporarily_busy = False
    module.sync_survey_rows(current, {project_id: "AX"}, "sheet", "tab", stop)
    edited = [
        ["타임스탬프", "프로젝트 코드", "수정된 질문", "추가 질문"],
        [submitted, "AX", "새 응답 편집", "추가 답변"],
        ["1", "AX", "이전 응답 편집"],
    ]
    module.sync_survey_rows(edited, {project_id: "AX"}, "sheet", "tab", stop)
    assert calls == ["generation", "mail", "clickup"]
    job, = client.get(path).json()["jobs"]
    assert (job["generation"], job["mail"], job["clickup"]) == ("done", "done", "failed")
    assert client.post(path + f"/{job['id']}/retry", headers=ORIGIN).status_code == 200
    module.sync_survey_rows(current, {project_id: "AX"}, "sheet", "tab", stop)
    assert calls == ["generation", "mail", "clickup", "clickup"]
    assert client.get(path).json()["jobs"][0]["clickup"] == "done"
    created, = [item for item in client.get("/api/projects").json() if item["id"] != project_id]
    assert created["name"] == "운영관리팀 · 11/10"
    assert created["stage"] == "interview"
    assert client.get(f"/api/projects/{created['id']}/interview-rounds").json()[0]["guide"] == "생성된 질문지"
    assert not any(item["guide"] for item in client.get(f"/api/projects/{project_id}/interview-rounds").json())
    assert client.get(workflow_path).json() == original_workflow


def test_automation_migration_suppresses_queued_legacy_mail(client, monkeypatch):
    monkeypatch.setattr(module, "LOCAL", True)
    with Session(module.engine) as db:
        db.add(module.Organization(id=module.LOCAL_ORG_ID, name="자동화 테스트"))
        db.commit()
    project_id = client.post("/api/projects", json={"name": "자동화"}, headers=ORIGIN).json()["id"]
    sent = []
    monkeypatch.setattr(module, "deliver_interview_email", lambda job, title: sent.append(job.id))
    with Session(module.engine) as db:
        db.add(module.SurveyAutomation(project_id=project_id, enabled=True, source='["sheet", "tab", null]'))
        db.add(module.SurveyDelivery(project_id=project_id, id="legacy", response="기존 응답",
                                     generation="done", email="test@example.test", clickup_list="", created=1))
        db.commit()
    values = [["타임스탬프", "응답"], ["1", "기존 응답"]]
    for _ in range(2):
        module.sync_survey_rows(values, {project_id: None}, "sheet", "tab", module.Event())
    assert not sent
    job, = client.get(f"/api/projects/{project_id}/survey-automation").json()["jobs"]
    assert job["mail"] == "skipped"


def test_clickup_delivery_creates_child_page(monkeypatch):
    import io
    import json

    monkeypatch.setenv("AX_CLICKUP_TOKEN", "test-token")

    def open_request(request, timeout):
        assert request.full_url == "https://api.clickup.com/api/v3/workspaces/123/docs/abc-1/pages"
        assert request.get_method() == "POST"
        assert json.loads(request.data) == {
            "name": "2차 질문지", "parent_page_id": "abc-2",
            "content": "질문 내용", "content_format": "text/md",
        }
        return io.BytesIO(b'{"id":"abc-3"}')

    monkeypatch.setattr(module, "build_opener", lambda *args: SimpleNamespace(open=open_request))
    assert module.deliver_interview_clickup_page(
        SimpleNamespace(guide="질문 내용"), "2차 질문지",
        "https://app.clickup.com/123/v/dc/abc-1/abc-2",
    ) == "https://app.clickup.com/123/v/dc/abc-1/abc-3"
    # The answers page carries the list without the section heading.
    assert module.survey_response_page("소속: 운영관리팀\n주요 업무: 정산") == (
        "**소속** 운영관리팀\n\n## 개선 방향과 기대\n\n**소속**\n\n운영관리팀\n\n**주요 업무**\n\n정산")
    assert module.survey_response_section("소속: 운영관리팀\n주요 업무: 정산") == (
        "## 사전 설문 응답 원본\n\n- **소속**: 운영관리팀\n- **주요 업무**: 정산")
    assert module.survey_response_page("") == ""
    # The sheet keeps its columns out of number order and breaks long questions over lines. The page puts them right.
    stored = ("타임스탬프: 2026. 11. 12\nQ08. 개선하고 싶은 업무는?: 경비 작성\nQ12. 불편한 점은?: 반복 입력\n둘째 줄 답\n"
              "Q09. 순서는?: 명세서 확인\nQ13-1. 시도한 방법은?: 매크로\nQ13. 적합한 방식은?: 자동화\n"
              "Q19. 후속 인터뷰 참여자\n\n이름과 소속을 적어주세요.  : 홍길동\nQ18. 참여 방식은?: 인터뷰\n"
              "Q20. 대면 인터뷰 희망날짜를 적어주세요. \n: 11월 16일\nB01. 쓰는 프로그램은?: 엑셀\n"
              "업무를 더 편리하게 할 기능이 있으면 좋을까요?: 원스톱\n"
              "Q06-2.  어려운 점은 무엇인가요?  \n“기술·인력 중 적어주세요.\n예시: 인력 부족: 데이터가 없음\nQ02. 소속은?: UX그룹")
    assert module.survey_response_section(stored).splitlines()[2:] == [
        "- **타임스탬프**: 2026. 11. 12", "- **Q02. 소속은?**: UX그룹", "- **Q06-2. 어려운 점은 무엇인가요?**: 데이터가 없음",
        "- **Q08. 개선하고 싶은 업무는?**: 경비 작성", "- **Q09. 순서는?**: 명세서 확인", "- **Q12. 불편한 점은?**: 반복 입력 둘째 줄 답",
        "- **Q13. 적합한 방식은?**: 자동화", "- **Q13-1. 시도한 방법은?**: 매크로", "- **Q18. 참여 방식은?**: 인터뷰",
        "- **Q19. 후속 인터뷰 참여자**: 홍길동", "- **Q20. 대면 인터뷰 희망날짜를 적어주세요.**: 11월 16일",
        "- **B01. 쓰는 프로그램은?**: 엑셀", "- **업무를 더 편리하게 할 기능이 있으면 좋을까요?**: 원스톱"]
    # On its own page the same answers are grouped under headings, each question in bold with the answer below it.
    page = module.survey_response_page(stored).split("\n\n")
    assert page[0] == "**소속** UX그룹 · **제출** 2026. 11. 12"
    assert [line for line in page if line.startswith("## ")] == [
        "## 응답자", "## 평소 업무와 AI 활용", "## 개선하고 싶은 업무", "## 개선 방향과 기대", "## 후속 참여와 일정"]
    assert page[page.index("## 개선하고 싶은 업무"):page.index("## 개선 방향과 기대")] == [
        "## 개선하고 싶은 업무", "**Q08. 개선하고 싶은 업무는?**", "경비 작성", "**Q09. 순서는?**", "명세서 확인",
        "**Q12. 불편한 점은?**", "반복 입력 둘째 줄 답"]
    assert page[-2:] == ["**Q20. 대면 인터뷰 희망날짜를 적어주세요.**", "11월 16일"]
    # With a survey response, the page ends with the original answers.
    assert module.clickup_content(SimpleNamespace(guide="질문 내용", response="소속: 운영관리팀\n주요 업무: 정산\n마감 대응")) == (
        "질문 내용\n\n---\n\n## 사전 설문 응답 원본\n\n- **소속**: 운영관리팀\n- **주요 업무**: 정산 마감 대응")


def test_long_recording_is_saved_as_one_attachment(client, monkeypatch, tmp_path):
    from uuid import uuid4

    monkeypatch.setenv("AX_RECORDINGS_DIR", str(tmp_path / "recordings"))
    login(client)
    project_id = client.post("/api/projects", json={"name": "긴 녹음"}, headers=ORIGIN).json()["id"]
    project = f"/api/projects/{project_id}"
    recording = project + f"/recordings/{uuid4()}"
    part = b"a" * (1024 * 1024)
    for index in range(26):
        result = client.put(recording, params={"offset": index * len(part)}, content=part, headers=ORIGIN)
        assert result.json()["offset"] == (index + 1) * len(part)
    assert client.put(recording, params={"offset": 0}, content=part, headers=ORIGIN).status_code == 200
    params = {"filename": "2026-11-09_14-05-27.webm", "interview_round": 1, "duration_seconds": 75.25}
    saved = client.post(recording + "/finish", params=params, headers=ORIGIN).json()
    assert saved["filename"] == params["filename"]
    assert saved["size"] == 26 * len(part)
    assert client.post(recording + "/finish", params=params, headers=ORIGIN).json()["id"] == saved["id"]
    attachment, = client.get(project + "/attachments").json()
    assert attachment["duration_seconds"] == 75.25
    download = client.get(project + "/attachments/" + saved["id"])
    assert download.content == part * 26


def test_automation_allows_no_code_for_dedicated_response_tab(client, monkeypatch):
    monkeypatch.setattr(module, "LOCAL", True)
    with Session(module.engine) as db:
        db.add(module.Organization(id=module.LOCAL_ORG_ID, name="테스트"))
        db.commit()
    first, second = [
        client.post("/api/projects", json={"name": name}, headers=ORIGIN).json()["id"]
        for name in ("첫 프로젝트", "두 번째 프로젝트")
    ]
    def link(project_id):
        with Session(module.engine) as db:
            db.add(module.GoogleSurveyLink(project_id=project_id, sheet_id="sheet", tab="tab",
                                          code=None, refresh_token="test"))
            db.commit()

    link(first)
    path = f"/api/projects/{first}/survey-automation"
    assert client.put(path, json={"enabled": True}, headers=ORIGIN).json()["enabled"]
    module.sync_survey_rows([["타임스탬프", "업무"]], {first: None}, "sheet", "tab", module.Event())
    assert client.get(path).json()["baseline_ready"]
    link(second)
    assert client.get(path).json()["needs_project_code"]
    assert client.put(path, json={"enabled": True}, headers=ORIGIN).status_code == 200
    other = f"/api/projects/{second}/survey-automation"
    assert client.get(other).json()["shared_auto_owned_elsewhere"]
    assert client.put(other, json={"enabled": True}, headers=ORIGIN).status_code == 409
    monkeypatch.setattr(module, "process_survey_delivery", lambda *_: None)
    headers = ["타임스탬프", "업무"]
    projects = {first: None, second: None}
    module.sync_survey_rows([headers, ["기존", "점검"]], projects, "sheet", "tab", module.Event())
    for _ in range(2):
        module.sync_survey_rows([headers, ["기존", "점검"], ["신규", "승인"]], projects, "sheet", "tab", module.Event())
    assert len(client.get(path).json()["jobs"]) == 1
    assert client.get(other).json()["jobs"] == []
    assert client.put(path, json={"enabled": False}, headers=ORIGIN).status_code == 200
    assert client.put(other, json={"enabled": True}, headers=ORIGIN).status_code == 200

def test_interview_email_has_response_subject_and_safe_html(monkeypatch):
    monkeypatch.setenv("AX_SMTP_HOST", "smtp.example.test")
    monkeypatch.setenv("AX_SMTP_FROM", "from@example.test")
    monkeypatch.delenv("AX_SMTP_USER", raising=False)
    sent = []

    class MailServer:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            pass

        def send_message(self, message):
            sent.append(message)

    monkeypatch.setattr(module.smtplib, "SMTP_SSL", lambda *args, **kwargs: MailServer())
    monkeypatch.delenv("AX_SMTP_PORT", raising=False)
    module.deliver_interview_email(SimpleNamespace(
        email="to@example.test",
        response="타임스탬프: 2026. 11. 9. 오후 2:00\n어느 팀에 소속되어 있나요?: 정보보안팀\n주요 업무: 접근 권한 검토",
        guide=("## 인터뷰 목적\n| 근거 구분 | 확인 상태 |\n\n|---|:---|\n"
               "\n| 현재 설문 | 예외 사례 확인 필요 |\n| 이전 회차 | <script>test</script> |\n"
               "\n## 핵심 질문\n1. **승인자**는 누구인가요?"),
    ), "1차 질문지")
    message, = sent
    assert all(value in message["Subject"] for value in ("정보보안팀", "오후 2:00", "접근 권한 검토"))
    html = message.get_body(preferencelist=("html",)).get_content()
    assert "<ol " in html and "<strong>승인자</strong>" in html
    assert "&lt;script&gt;" in html and "<script>" not in html
    assert "<ul " in html and "<strong>현재 설문</strong> — 예외 사례 확인 필요" in html
    plain = message.get_body(preferencelist=("plain",)).get_content()
    assert "근거 구분 · 확인 상태" in plain and "현재 설문 — 예외 사례 확인 필요" in plain
    assert "|" not in html and "|" not in plain
    # The survey answers behind the questionnaire come with it, in the mail and as a file.
    assert "사전 설문 응답 원본" in html and "<strong>주요 업무</strong>: 접근 권한 검토" in html
    assert "주요 업무: 접근 권한 검토" in plain
    attachment, = message.iter_attachments()
    assert attachment.get_filename() == "사전 설문 응답.txt"
    assert "어느 팀에 소속되어 있나요?: 정보보안팀" in attachment.get_content()


def test_workflow_json_round_trip_preserves_links_and_settings(client):
    login(client)
    project = client.post("/api/projects", json={"name": "워크플로우 이전"}, headers=ORIGIN).json()
    path = f"/api/projects/{project['id']}"
    original = client.get(path + "/workflow").json()
    original["links"][0].update(sourceHandle="bottom", targetHandle="top", bendX=12, bendY=-9)
    original["positions"]["1"] = {"x": 200, "y": 300}
    assert client.put(path + "/workflow", json=original, headers=ORIGIN).status_code == 200
    settings = {"instructions": "근거를 요약하세요.", "extra_prompt": "표로 정리", "skills": "출처 표시"}
    assert client.put(path + "/agents/1", json=settings, headers=ORIGIN).status_code == 200
    with Session(module.engine) as db:
        db.get(module.AgentState, (project["id"], "1")).output = "내부 인터뷰 내용"
        db.commit()
    moved = {**original["positions"], "1": {"x": 240, "y": 360}}
    assert client.patch(path + "/workflow/positions", json=moved, headers=ORIGIN).status_code == 200
    original["positions"] = moved
    assert client.get(path + "/workflow").json() == original
    assert client.get(path + "/agents").json()["1"]["output"] == "내부 인터뷰 내용"
    exported = client.get(path + "/workflow/export")
    assert exported.status_code == 200
    assert "내부 인터뷰 내용" not in exported.text
    response = client.post("/api/workflows/import", json={**exported.json(), "name": "새 이름"}, headers=ORIGIN)
    assert response.status_code == 201
    restored = response.json()
    assert restored["id"] != project["id"]
    assert restored["name"] == "새 이름"
    target = f"/api/projects/{restored['id']}"
    assert client.get(target + "/workflow").json() == original
    assert client.get(path + "/workflow").json() == original
    agent = client.get(target + "/agents").json()["1"]
    assert all(agent[key] == value for key, value in settings.items())
    assert agent["output"] == ""

    library = "/api/workflow-library"
    saved = client.post(library, json={**exported.json(), "name": "공통 인터뷰"}, headers=ORIGIN)
    assert saved.status_code == 201
    assert client.get(library).json() == [saved.json()]
    snapshot = client.get(f"{library}/{saved.json()['id']}").json()
    assert snapshot == {**exported.json(), "name": "공통 인터뷰"}
    reused = client.post("/api/workflows/import", json=snapshot, headers=ORIGIN)
    assert reused.status_code == 201
    assert client.get(f"/api/projects/{reused.json()['id']}/workflow").json() == original
    assert client.get(path + "/workflow").json() == original

    empty = client.post("/api/projects", json={"name": "빈 프로젝트", "empty_canvas": True}, headers=ORIGIN).json()
    empty_path = f"/api/projects/{empty['id']}/workflow"
    imported = client.post(empty_path + "/import", json=exported.json(), headers=ORIGIN)
    assert imported.status_code == 200
    assert imported.json()["id"] == empty["id"]
    assert imported.json()["name"] == empty["name"]
    assert client.get(empty_path).json() == original
    assert client.post(empty_path + "/import", json=exported.json(), headers=ORIGIN).status_code == 409


def test_rename_and_delete_project_preserve_other_workflows(client, monkeypatch, tmp_path):
    login(client)
    monkeypatch.setenv("AX_RECORDINGS_DIR", str(tmp_path / "recordings"))
    project = client.post("/api/projects", json={"name": "원본"}, headers=ORIGIN).json()
    path = f"/api/projects/{project['id']}"
    workflow = client.get(path + "/workflow").json()
    workflow["links"][0].update(sourceHandle="bottom", targetHandle="top", bendX=12, bendY=-9)
    assert client.put(path + "/workflow", json=workflow, headers=ORIGIN).status_code == 200
    copy = client.post("/api/workflows/import", json=client.get(path + "/workflow/export").json(), headers=ORIGIN).json()
    assert client.put(path, json={"name": "새 이름"}, headers=ORIGIN).json()["name"] == "새 이름"
    assert client.get(path + "/workflow").json() == workflow
    recording = module.recording_path(project["id"], "sample")
    recording.parent.mkdir(parents=True)
    recording.write_bytes(b"recording")
    assert client.delete(path, headers=ORIGIN).status_code == 200
    assert client.get(path + "/workflow").status_code == 404
    assert not recording.exists()
    assert client.get(f"/api/projects/{copy['id']}/workflow").json() == workflow


def test_workflow_chat_proposes_without_writing_and_rejects_stale_apply(client, monkeypatch):
    monkeypatch.setattr(module, "LOCAL", True)
    with Session(module.engine) as db:
        db.add(module.Organization(id=module.LOCAL_ORG_ID, name="로컬 테스트"))
        db.commit()
    project = client.post("/api/projects", json={"name": "채팅 테스트"}, headers=ORIGIN).json()
    path = f"/api/projects/{project['id']}/workflow"
    original = client.get(path).json()
    original["links"][0].update(sourceHandle="bottom", targetHandle="top", bendX=12, bendY=-9)
    assert client.put(path, json=original, headers=ORIGIN).status_code == 200
    monkeypatch.setenv("AX_CODEX_ENABLED", "true")
    proposal = module.WorkflowChatProposal(
        reply="보안 위험 노드를 추가합니다.",
        agents=[{"id": "a", "name": "보안 위험 정리", "instructions": "위험을 요약하세요."}],
        links=[{"source": "1", "target": "a"}],
    )
    def run_chat_model(_prompt, *, output_schema, model):
        assert model == "gpt-6.1-sol"
        return proposal.model_dump_json(), {}

    monkeypatch.setattr(module, "run_codex", run_chat_model)
    response = client.post(path + "/chat", json={"message": "보안 위험 정리 추가", "model": "gpt-6.1-sol"},
                           headers=ORIGIN)
    assert response.status_code == 200, response.text
    bundle = response.json()
    assert client.get(path).json() == original
    applied = client.post(path + "/chat/apply", json=bundle, headers=ORIGIN)
    assert applied.status_code == 200
    saved = client.get(path).json()
    assert saved["links"] == original["links"] + [{"source": "1", "target": "a"}]
    assert saved["custom_agents"][0]["instructions"] == "위험을 요약하세요."
    assert client.post(path + "/chat/apply", json=bundle, headers=ORIGIN).status_code == 409
    assert client.get(path).json() == saved


def test_shared_google_survey_reuses_connection_with_manual_selection(client, monkeypatch):
    monkeypatch.setattr(module, "LOCAL", True)
    monkeypatch.setenv("AX_GOOGLE_CLIENT_ID", "test.apps.googleusercontent.com")
    monkeypatch.setenv("AX_GOOGLE_CLIENT_SECRET", "test-secret")
    with Session(module.engine) as db:
        db.add(module.Organization(id=module.LOCAL_ORG_ID, name="로컬 테스트"))
        db.commit()

    def create(name):
        project = client.post("/api/projects", json={"name": name}, headers=ORIGIN).json()
        return "/api/projects/" + project["id"]

    old = create("기존")
    new = create("새 프로젝트")
    with Session(module.engine) as db:
        db.add(module.GoogleSurveyLink(project_id=old.rsplit("/", 1)[1], sheet_id="shared-id",
                                       tab="응답", code="old", refresh_token="test-refresh-token"))
        db.commit()

    path = new + "/google-survey"
    assert client.get(path).json()["shared_tab"] == "응답"
    result = client.post(path + "/shared-source", headers=ORIGIN)
    assert result.status_code == 200
    assert result.json()["connected"]
    assert result.json()["uses_shared_sheet"]
    assert result.json()["code"] is None
    assert "test-refresh-token" not in result.text
    assert client.get(new + "/survey-automation").json()["enabled"] is False
    assert client.put(new + "/survey-automation", json={"enabled": False, "project_code": "old"}, headers=ORIGIN).status_code == 409

    def read_sheet(link, client_id, client_secret):
        assert link.sheet_id == "shared-id"
        assert link.refresh_token == "test-refresh-token"
        return [["시간", "프로젝트 코드", "답변"], ["1", "old", "기존 답변"], ["2", "new", "새 답변"]]

    monkeypatch.setattr(module, "read_google_survey", read_sheet)
    preview = client.get(path + "/preview").json()
    assert preview["total"] == 2
    monkeypatch.setenv("AX_CODEX_ENABLED", "true")

    def generate(prompt, **kwargs):
        assert "새 답변" in prompt and "프로젝트 코드: new" in prompt
        assert "기존 답변" not in prompt
        return "선택한 응답의 질문지", None

    monkeypatch.setattr(module, "run_codex", generate)
    selected = client.post(path + "/selection", json={"ids": [preview["ids"][0]]}, headers=ORIGIN)
    assert selected.status_code == 200
    assert selected.json()["output"] == "선택한 응답의 질문지"
    assert not client.get(old + "/agents").json()["0"]["output"]
    sent = []
    monkeypatch.setattr(module, "deliver_interview_email", lambda job, title: sent.append(("mail", job.email)))
    doc_url = "https://app.clickup.com/123/v/dc/doc-id/parent-id"

    answers_url = "https://app.clickup.com/123/v/dc/doc-id/answers-id"

    def send_clickup(job, title, url, content=None):
        answers = title.endswith("] 사전 설문 응답")
        sent.append(("answers", url, answers, content) if answers else ("clickup", url))
        return url + "-new"

    monkeypatch.setattr(module, "deliver_interview_clickup_page", send_clickup)
    monkeypatch.setattr(module, "append_clickup_page", lambda url, text: sent.append(("link", url, text)))
    saved = client.put(new + "/survey-automation", json={
        "enabled": True, "destinations_only": True,
        "email": "recipient@example.test", "clickup_doc": doc_url, "clickup_response_doc": answers_url,
    }, headers=ORIGIN)
    assert saved.status_code == 200
    assert not saved.json()["enabled"]
    # The screen only learns whether each destination is set, never the addresses.
    assert saved.json()["destinations"] == {"mail": True, "clickup": True, "responses": True}
    assert not {"email", "clickup_doc", "clickup_response_doc", "defaults"} & saved.json().keys()
    assert "recipient@example.test" not in saved.text and doc_url not in saved.text
    assert client.put(new + "/survey-automation", json={"enabled": True, "destinations_only": True, "email": "recipient@example.test",
                                                         "clickup_doc": doc_url, "clickup_response_doc": "https://example.test/x"},
                      headers=ORIGIN).status_code == 422
    for _ in range(2):
        delivered = client.post(path + "/selection", json={"ids": [preview["ids"][0]]}, headers=ORIGIN)
        assert delivered.status_code == 200
        assert delivered.json()["delivery"] == {"mail": "done", "clickup": "done", "clickup_url": doc_url + "-new"}
    # The questionnaire goes under one page and the answers it came from under the other.
    assert sent[:2] == [("mail", "recipient@example.test"), ("clickup", doc_url)] and len(sent) == 4
    assert sent[2][:3] == ("answers", answers_url, True) and sent[2][3].startswith("## ")
    # Each page ends with a link to the other.
    assert sent[2][3].endswith(f"[→ 대면 인터뷰 질문지 보기]({doc_url}-new)")
    assert sent[3] == ("link", doc_url + "-new", f"\n\n---\n\n[→ 사전 설문 응답 보기]({answers_url}-new)")
    assert len(client.get(new + "/interview-rounds").json()) == 1
    assert client.put(new + "/survey-automation", json={"enabled": False, "project_code": "new"}, headers=ORIGIN).status_code == 200
    assert client.get(path + "/preview").json()["rows"] == [["2", "new", "새 답변"]]


def test_empty_project_progress_follows_saved_work(client):
    login(client)
    created = client.post("/api/projects", json={"name": "빈 프로젝트", "empty_canvas": True}, headers=ORIGIN).json()
    path = f"/api/projects/{created['id']}"
    workflow = client.get(path + "/workflow").json()
    assert workflow == {"interview_nodes": False, "links": [], "positions": {}, "custom_agents": []}
    assert created["progress_stage"] == "intake"
    with Session(module.engine) as db:
        db.add(module.Attachment(project_id=created["id"], kind="transcript", filename="interview.txt",
                                 size=4, content=b"test"))
        db.commit()
    assert client.get(path).json()["progress_stage"] == "interview"

    template = client.get(path + "/workflow/interview-template").json()
    assert client.put(path + "/workflow", json=template, headers=ORIGIN).status_code == 200
    with Session(module.engine) as db:
        db.add(module.AgentState(project_id=created["id"], stage="1", instructions="분석", output="분석 결과"))
        db.commit()
    assert client.get(path).json()["progress_stage"] == "planning"
    with Session(module.engine) as db:
        db.add(module.AgentState(project_id=created["id"], stage="3", instructions="기획", output="기획서", approved=True))
        db.commit()
    assert client.get(path).json()["progress_stage"] == "review"
    with Session(module.engine) as db:
        for stage in ("4", "p"):
            db.add(module.AgentState(project_id=created["id"], stage=stage, instructions="산출물", output="결과"))
        db.commit()
    assert client.get("/api/projects").json()[0]["progress_stage"] == "completed"


def test_approved_independent_branches_run_together(client, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    login(client)
    project = client.post("/api/projects", json={"name": "병렬 실행"}, headers=ORIGIN).json()
    project_id = project["id"]
    with Session(module.engine) as db:
        stored = db.get(module.Project, project_id)
        actor = SimpleNamespace(org_id=stored.org_id)
        db.add(module.AgentState(project_id=project_id, stage="3", instructions="기획서",
                                 output="승인된 기획서", approved=True))
        db.commit()
    monkeypatch.setattr(module, "LOCAL", True)
    monkeypatch.setenv("AX_CODEX_ENABLED", "true")
    barrier = Barrier(2)

    def generate(_prompt, **kwargs):
        schema = kwargs["output_schema"]
        if not schema or schema["title"] == "PrototypePlan":
            barrier.wait(timeout=5)
        if schema and schema["title"] == "PrototypePlan":
            return ('{"screens":[{"title":"목록","layout":"list","purpose":"업무 확인",'
                    '"evidence":"기획서","primary_action":"목록 조회","requirement_ids":["R-09","T-01"]}]}', None)
        if kwargs["output_schema"]:
            return ('{"screens":[{"title":"목록","description":"예시","layout":"list",'
                    '"columns":["이름"],"rows":[["예시"]],"sections":["요약"],"actions":[],'
                    '"requirements":[{"id":"R-09","where":"목록의 이름 열"},{"id":"X-99","where":"없는 항목"}]}]}', None)
        return "개발 작업 결과", None

    monkeypatch.setattr(module, "run_codex", generate)

    def run(stage):
        with Session(module.engine) as db:
            return module.run_agent(project_id, stage, actor, db)

    with ThreadPoolExecutor(max_workers=2) as workers:
        tasks = [workers.submit(run, stage) for stage in ("4", "p")]
        assert tasks[0].result()["output"] == "개발 작업 결과"
        assert "목록" in tasks[1].result()["output"]
        # The screen says which plan items it implements and where. Items the design did not name are dropped.
        assert json.loads(tasks[1].result()["output"])["screens"][0]["requirements"] == [
            {"id": "R-09", "request": "", "where": "목록의 이름 열", "target": "screen"},
            {"id": "T-01", "request": "", "where": "", "target": "screen"}]
        assert json.loads(tasks[1].result()["output"])["plan_ids"] == []
        assert module.plan_item_ids("R-01과 R-02를 GPT-4로 처리하고 MVP-01, MVP-02a, R-01을 확인") == [
            "R-01", "R-02", "MVP-01", "MVP-02a"]
        assert module.plan_item_texts("| `R-01` | 지표 정의 승인 | 높음 |\n- **R-02** 절감 시간 표기 방식 확정") == {
            "R-01": "지표 정의 승인 · 높음", "R-02": "R-02 절감 시간 표기 방식 확정"}
    with Session(module.engine) as db:
        assert db.get(module.AgentState, (project_id, "4")).output
        assert db.get(module.AgentState, (project_id, "p")).output


def test_chat_tools_are_applied_to_selected_node_only(client, monkeypatch):
    monkeypatch.setattr(module, "LOCAL", True)
    monkeypatch.setenv("AX_CODEX_ENABLED", "true")
    monkeypatch.setenv("AX_AGENT_MCP_ENDPOINTS", '{"catalog":"https://mcp.example.test/mcp"}')
    with Session(module.engine) as db:
        db.add(module.Organization(id=module.LOCAL_ORG_ID, name="로컬 테스트"))
        db.commit()
    project = client.post("/api/projects", json={"name": "노드 도구", "empty_canvas": True}, headers=ORIGIN).json()
    path = f"/api/projects/{project['id']}"
    graph = {"interview_nodes": False, "links": [{"source": "a", "target": "b"}], "positions": {}, "custom_agents": [
        {"id": "a", "name": "요약", "instructions": "요약하세요."},
        {"id": "b", "name": "다른 에이전트", "instructions": "검토하세요."},
    ]}
    stored = client.put(path + "/workflow", json=graph, headers=ORIGIN)
    assert stored.status_code == 200
    graph = stored.json()
    proposal = module.WorkflowChatProposal(reply="연결할 도구를 찾았습니다.", agents=[], links=[], tools=[
        {"node": "a", "kind": "skill", "name": "research-synthesis"},
        {"node": "a", "kind": "skill", "name": "grill-me"},
        {"node": "a", "kind": "mcp", "name": "catalog"},
    ])

    def propose(prompt, **kwargs):
        assert '"selected_node": "a"' in prompt
        assert "research-synthesis" in prompt and "catalog" in prompt
        assert '"grill me": "grill-me"' in prompt
        assert "여기에 grill me 라는 스킬을 추가하게 해줘" in prompt
        return proposal.model_dump_json(), None

    monkeypatch.setattr(module, "run_codex", propose)
    response = client.post(path + "/workflow/chat", json={"message": "여기에 grill me 라는 스킬을 추가하게 해줘. research-synthesis와 catalog MCP도 추가해줘.", "selected_node": "a"},
                           headers=ORIGIN)
    assert response.status_code == 200
    payload = response.json()
    assert client.post(path + "/workflow/chat/apply", json=payload, headers=ORIGIN).status_code == 200
    assert client.post(path + "/workflow/chat/apply", json=payload, headers=ORIGIN).status_code == 200
    assert client.get(path + "/workflow").json() == graph
    settings = client.get(path + "/agents").json()
    assert settings["a"]["skills"].count("# research-synthesis") == 1
    assert settings["a"]["skills"].count("# grill-me") == 1
    assert settings["a"]["mcp"] == ["catalog"]
    assert settings["b"]["skills"] == "" and settings["b"]["mcp"] == []
    payload["proposal"]["tools"].append({"node": "a", "kind": "mcp", "name": "unregistered"})
    assert client.post(path + "/workflow/chat/apply", json=payload, headers=ORIGIN).status_code == 422

    def execute(prompt, **kwargs):
        assert "# research-synthesis" in prompt
        assert "# grill-me" in prompt and "후속 라운드" in prompt
        assert kwargs["mcp_servers"] == {"catalog": "https://mcp.example.test/mcp"}
        return "요약 결과", None

    monkeypatch.setattr(module, "run_codex", execute)
    assert client.post(path + "/agents/a/run", headers=ORIGIN).json()["output"] == "요약 결과"

    from io import BytesIO
    from types import SimpleNamespace

    def read_skill(url, *, timeout):
        assert url == "https://raw.githubusercontent.com/example/skills/main/viral-recipe/SKILL.md"
        return BytesIO("검토 지침".encode())

    monkeypatch.setattr(module, "build_opener", lambda *_: SimpleNamespace(open=read_skill))
    source = "https://github.com/example/skills/blob/main/viral-recipe/SKILL.md"
    response = client.post(path + "/workflow/chat", json={"message": source + " 스킬 설치해줘", "selected_node": "a"},
                           headers=ORIGIN)
    assert response.status_code == 200
    assert response.json()["proposal"]["tools"][0]["source"] == source
    assert source not in client.get(path + "/agents").json()["a"]["skills"]
    assert client.post(path + "/workflow/chat/apply", json=response.json(), headers=ORIGIN).status_code == 200
    assert client.get(path + "/workflow").json() == graph
    settings = client.get(path + "/agents").json()
    assert source in settings["a"]["skills"] and "검토 지침" in settings["a"]["skills"]
    assert settings["b"]["skills"] == ""

    draft = module.WorkflowChatDraft(reply="검색할게요.", agents=[], links=[], skill_searches=[
        {"node": "a", "name": "Taste skill"}, {"node": "a", "name": "apple-design"},
    ])
    monkeypatch.setattr(module, "run_codex", lambda *_args, **_kwargs: (draft.model_dump_json(), None))
    responses = {
        "https://skills.sh/api/search?q=apple-design":
            '{"skills":[{"source":"emilkowalski/skills","name":"apple-design","installs":282989},'
            '{"source":"another/skills","name":"apple-design","installs":13693}]}',
        "https://api.github.com/repos/emilkowalski/skills/git/trees/HEAD?recursive=1":
            '{"tree":[{"type":"blob","path":"skills/apple-design/SKILL.md"}]}',
        "https://raw.githubusercontent.com/emilkowalski/skills/HEAD/skills/apple-design/SKILL.md": "Apple 지침",
        "https://raw.githubusercontent.com/Leonxlnx/taste-skill/main/skills/taste-skill/SKILL.md": "Taste 지침",
    }
    monkeypatch.setattr(module, "build_opener", lambda *_: SimpleNamespace(
        open=lambda url, **_kwargs: BytesIO(responses[url].encode()),
    ))
    response = client.post(path + "/workflow/chat", json={
        "message": "Taste skill, apple-design 이 스킬들 설치해줘", "selected_node": "a",
    }, headers=ORIGIN)
    assert response.status_code == 200
    payload = response.json()
    assert [tool["name"] for tool in payload["proposal"]["tools"]] == ["taste-skill", "apple-design"]
    assert client.post(path + "/workflow/chat/apply", json=payload, headers=ORIGIN).status_code == 200
    assert client.get(path + "/workflow").json() == graph
    settings = client.get(path + "/agents").json()
    assert "Taste 지침" in settings["a"]["skills"] and "Apple 지침" in settings["a"]["skills"]
    assert settings["b"]["skills"] == ""

    def revise(prompt, **kwargs):
        assert '"selected_instructions": "요약하세요."' in prompt
        return module.WorkflowChatDraft(reply="실행 지침을 보강했습니다.", agents=[], links=[],
                                        revised_instructions="요약하고 원문 근거를 표시하세요.").model_dump_json(), None

    monkeypatch.setattr(module, "run_codex", revise)
    response = client.post(path + "/workflow/chat", json={
        "message": "기존 프롬프트에 원문 근거를 표시하도록 수정해줘", "selected_node": "a",
    }, headers=ORIGIN)
    assert response.status_code == 200
    payload = response.json()
    assert payload["prompt_edit"]["previous"] == "요약하세요."
    assert client.get(path + "/agents").json()["a"]["instructions"] == "요약하세요."
    assert client.post(path + "/workflow/chat/apply", json=payload, headers=ORIGIN).status_code == 200
    assert client.get(path + "/workflow").json() == graph
    revised = client.get(path + "/agents").json()
    assert revised["a"]["instructions"] == "요약하고 원문 근거를 표시하세요."
    assert revised["a"]["skills"] == settings["a"]["skills"] and revised["b"] == settings["b"]
    assert client.post(path + "/workflow/chat/apply", json=payload, headers=ORIGIN).status_code == 409


def test_claude_models_use_claude_cli(monkeypatch):
    calls = []

    def fake_run(command, **kwargs):
        calls.append((command, kwargs))
        return SimpleNamespace(returncode=0, stdout=json.dumps({
            "type": "result", "is_error": False, "result": "",
            "structured_output": {"answer": "안녕"},
            "usage": {"input_tokens": 10, "cache_creation_input_tokens": 5,
                      "cache_read_input_tokens": 20, "output_tokens": 7}}))

    monkeypatch.setenv("AX_CLAUDE_BIN", "claude-test-bin")
    monkeypatch.setattr(module.shutil, "which", lambda name: "/bin/" + name)
    monkeypatch.setenv("CLAUDECODE", "1")
    monkeypatch.setattr(module.subprocess, "run", fake_run)
    schema = {"type": "object", "properties": {"answer": {"type": "string"}}}
    content, usage = module.run_codex("질문", output_schema=schema, model="claude-sonnet-5-5",
                                      mcp_servers={"docs": "http://localhost:9000/mcp"})
    assert json.loads(content) == {"answer": "안녕"}
    assert usage == {"input_tokens": 35, "cached_input_tokens": 20, "output_tokens": 7}
    command, kwargs = calls[0]
    assert command[0] == "/bin/claude-test-bin"
    assert command[command.index("--model") + 1] == "claude-sonnet-5-5"
    assert "--json-schema" in command and "mcp__docs" in command
    assert kwargs["input"] == "질문" and "CLAUDECODE" not in kwargs["env"]
    assert command[command.index("--tools") + 1] == "" and "WebSearch" not in command

    # Web search adds only the search tool, next to any MCP tools.
    module.run_codex("질문", output_schema=schema, model="claude-sonnet-5-5", web_search=True, mcp_servers={"docs": "http://localhost:9000/mcp"})
    command = calls[1][0]
    assert command[command.index("--tools") + 1] == "WebSearch"
    assert command[command.index("--allowedTools") + 1:command.index("--allowedTools") + 3] == ["WebSearch", "mcp__docs"]
    assert "WebFetch" not in command and module.WEB_SEARCH_STAGES == {"2"}

    monkeypatch.setattr(module.subprocess, "run", lambda *args, **kwargs: SimpleNamespace(
        returncode=1, stdout=json.dumps({"is_error": True, "result": "Not logged in · Please run /login"})))
    with pytest.raises(module.HTTPException) as error:
        module.run_codex("질문", model="claude-haiku-5-5")
    assert error.value.status_code == 503 and "로그인" in error.value.detail


def test_default_model_is_claude_and_codex_runs_only_when_chosen(monkeypatch):
    seen = []
    monkeypatch.setattr(module, "run_codex_cli", lambda prompt, **kwargs: seen.append(kwargs["model"]) or ("codex", None))
    monkeypatch.setattr(module, "run_claude", lambda prompt, **kwargs: seen.append(kwargs["model"]) or ("claude", None))
    assert module.run_codex("질문", model="")[0] == "claude"
    assert module.run_codex("질문", model="gpt-6-luna")[0] == "codex"
    assert seen == [module.DEFAULT_AGENT_MODEL, "gpt-6-luna"]
    assert module.DEFAULT_AGENT_MODEL.startswith("claude-")
    # Each built-in agent has its own model unless the node chooses one.
    chosen = SimpleNamespace(model="claude-opus-5-5")
    assert module.stage_model("5") == "claude-haiku-5-5"
    assert module.stage_model("3", SimpleNamespace(model="")) == "claude-opus-5-5"
    assert module.stage_model("5", chosen) == "claude-opus-5-5"
    assert module.stage_model("a") == ""


def test_any_node_can_feed_another_like_n8n(client):
    login(client)
    project = client.post("/api/projects", json={"name": "자유 연결"}, headers=ORIGIN).json()
    path = f"/api/projects/{project['id']}/workflow"
    original = client.get(path).json()
    original["links"][0].update(sourceHandle="bottom", targetHandle="top", bendX=8, bendY=-4)
    assert client.put(path, json=original, headers=ORIGIN).status_code == 200

    def save(*extra):
        graph = {**original, "links": [*original["links"],
                                       *({"source": s, "target": t} for s, t in extra)]}
        return client.put(path, json=graph, headers=ORIGIN)

    # Built-in nodes that used to be closed now accept inputs.
    accepted = save(("2", "approve"), ("survey", "5"), ("survey", "interview"))
    assert accepted.status_code == 200, accepted.text
    stored = client.get(path).json()
    assert stored["links"][0] == original["links"][0]
    assert {"source": "2", "target": "approve"} in stored["links"]
    # The survey node is the start node and the dashed default flow still counts for cycles.
    assert save(("1", "survey")).status_code == 422
    assert save(("1", "0")).status_code == 422
    assert save(("5", "0")).status_code == 422
    assert save(("1", "1")).status_code == 422


def test_linked_results_reach_built_in_input_nodes(client):
    login(client)
    project = client.post("/api/projects", json={"name": "참고 결과"}, headers=ORIGIN).json()
    project_id = project["id"]
    path = f"/api/projects/{project_id}/workflow"
    graph = client.get(path).json()
    graph["links"] += [{"source": "survey", "target": "5"}, {"source": "approve", "target": "5"}]
    assert client.put(path, json=graph, headers=ORIGIN).status_code == 200
    with Session(module.engine) as db:
        definition = module.workflow_definition(db, project_id)
        # Missing results are skipped instead of blocking the run.
        assert module.linked_reference_outputs(db, project_id, "5", definition) == []
        db.add(module.AgentState(project_id=project_id, stage="3", instructions="기획서",
                                 output="기획서 본문", approved=False))
        db.commit()
        assert module.linked_reference_outputs(db, project_id, "5", definition) == []
        db.get(module.AgentState, (project_id, "3")).approved = True
        db.commit()
        assert module.linked_reference_outputs(db, project_id, "5", definition) == [
            {"type": "linked_agent_output", "agent": "3", "output": "기획서 본문"}]


def test_round_links_carry_previous_round_results(client):
    login(client)
    project = client.post("/api/projects", json={"name": "회차 연결"}, headers=ORIGIN).json()
    project_id = project["id"]
    path = f"/api/projects/{project_id}/workflow"
    graph = client.get(path).json()
    assert "round_links" not in graph
    graph["links"][0].update(sourceHandle="bottom", targetHandle="top", bendX=5, bendY=6)
    # A backward link would be a cycle in one round but is fine across rounds.
    backward = {"source": "4", "target": "0", "sourceHandle": "left", "targetHandle": "bottom", "bendX": 3, "bendY": -7}
    assert client.put(path, json={**graph, "links": [*graph["links"], backward]}, headers=ORIGIN).status_code == 422
    saved = client.put(path, json={**graph, "round_links": [backward]}, headers=ORIGIN)
    assert saved.status_code == 200, saved.text
    reopened = client.get(path).json()
    assert reopened["round_links"] == [backward]
    assert reopened["links"] == graph["links"]
    moved = {**reopened["positions"], "1": {"x": 10, "y": 20}}
    assert client.patch(path + "/positions", json=moved, headers=ORIGIN).status_code == 200
    assert client.get(path).json()["round_links"] == [backward]
    for invalid in ([backward, backward], [{"source": "4", "target": "4"}], [{"source": "4", "target": "survey"}]):
        assert client.put(path, json={**reopened, "round_links": invalid}, headers=ORIGIN).status_code == 422

    with Session(module.engine) as db:
        definition = module.workflow_definition(db, project_id)
        db.add(module.AgentState(project_id=project_id, stage="4", instructions="작업", output="1차 개발 작업"))
        db.commit()
        assert module.previous_round_link_inputs(db, project_id, "0", definition, 1) == []
    # Creating the next round keeps every node's result, not only the four deliverables.
    assert client.post(f"/api/projects/{project_id}/interview-rounds", headers=ORIGIN).status_code == 201
    with Session(module.engine) as db:
        definition = module.workflow_definition(db, project_id)
        assert module.previous_round_link_inputs(db, project_id, "0", definition, 2) == [
            {"type": "previous_round_link", "interview_round": 1, "agent": "4", "output": "1차 개발 작업"}]
        assert module.previous_round_link_inputs(db, project_id, "1", definition, 2) == []
    rounds = f"/api/projects/{project_id}/interview-rounds"
    first = client.get(rounds + "/1/results").json()
    assert first["results"] == {"4": "1차 개발 작업"}
    # The finished round keeps its own canvas, and the new round starts without results.
    assert first["workflow"]["round_links"] == [backward]
    assert first["workflow"]["links"] == reopened["links"]
    assert client.get(rounds + "/2/results").json() == {"results": {}, "workflow": None, "approved": None}
    with Session(module.engine) as db:
        assert db.get(module.AgentState, (project_id, "4")).output == ""

    # The new round is a plain copy of the canvas. Nothing is added to it.
    current = client.get(path).json()
    assert current == {**reopened, "positions": moved}
    assert client.put(path, json={**current, "links": [*current["links"], {"source": "prev:4", "target": "1"}],
                                  "positions": {**current["positions"], "prev:4": {"x": -500, "y": 0}}},
                      headers=ORIGIN).status_code == 200
    with Session(module.engine) as db:
        definition = module.workflow_definition(db, project_id)
        # Node 1 already receives its own earlier deliverables, and node 4's result comes through the link.
        assert module.previous_round_link_inputs(db, project_id, "1", definition, 2) == [
            {"type": "previous_round_link", "interview_round": 1, "agent": "4", "output": "1차 개발 작업"}]
    assert client.put(path, json={**current, "links": [*current["links"], {"source": "1", "target": "prev:4"}]},
                      headers=ORIGIN).status_code == 422
    # The previous-round node feeds any node of the new canvas and never blocks a run.
    linked = {**current, "links": [*current["links"], {"source": "prev", "target": "2"}],
              "positions": {**current["positions"], "prev": {"x": -300, "y": -100}}}
    assert client.put(path, json=linked, headers=ORIGIN).status_code == 200
    assert client.put(path, json={**current, "links": [*current["links"], {"source": "2", "target": "prev"}]},
                      headers=ORIGIN).status_code == 422
    with Session(module.engine) as db:
        definition = module.workflow_definition(db, project_id)
        assert module.previous_round_link_inputs(db, project_id, "2", definition, 2) == [
            {"type": "previous_round_link", "interview_round": 1, "agent": "4", "output": "1차 개발 작업"}]
        db.add(module.AgentState(project_id=project_id, stage="1", instructions="분석", output="2차 분석"))
        db.add(module.TaskDecision(project_id=project_id, at=0, choice="go", reason="", score=0, unknowns=9, by=""))
        db.commit()
        assert [item["agent"] for item in module.connected_agent_inputs(db, project_id, "2", definition)] == ["1"]
    # A result linked back into the interview node goes on to the questionnaire and the analysis.
    latest = client.get(path).json()
    looped = {**latest, "round_links": [{"source": "4", "target": "interview"}]}
    assert client.put(path, json=looped, headers=ORIGIN).status_code == 200
    with Session(module.engine) as db:
        definition = module.workflow_definition(db, project_id)
        carried = {"type": "previous_round_link", "interview_round": 1, "agent": "4", "output": "1차 개발 작업"}
        for stage in ("0", "1", "5"):
            assert carried in module.previous_round_link_inputs(db, project_id, stage, definition, 2)
        assert module.previous_round_link_inputs(db, project_id, "3", definition, 2) == []
    # Editing the new canvas leaves the kept canvas of round 1 as it was.
    assert client.get(rounds + "/1/results").json()["workflow"] == first["workflow"]


def test_delete_latest_round_restores_previous_round(client):
    login(client)
    project = client.post("/api/projects", json={"name": "회차 삭제"}, headers=ORIGIN).json()
    project_id = project["id"]
    path = f"/api/projects/{project_id}/workflow"
    rounds = f"/api/projects/{project_id}/interview-rounds"
    first_canvas = client.get(path).json()
    first_canvas["links"][0].update(sourceHandle="bottom", targetHandle="top", bendX=4, bendY=-2)
    assert client.put(path, json=first_canvas, headers=ORIGIN).status_code == 200
    with Session(module.engine) as db:
        db.add(module.AgentState(project_id=project_id, stage="3", instructions="기획", output="1차 기획서", approved=True))
        db.add(module.AgentState(project_id=project_id, stage="4", instructions="작업", output="1차 개발 작업"))
        db.commit()
    assert client.delete(rounds + "/1", headers=ORIGIN).status_code == 409
    assert client.post(rounds, headers=ORIGIN).status_code == 201
    second = {**first_canvas, "round_links": [{"source": "4", "target": "interview"}]}
    assert client.put(path, json=second, headers=ORIGIN).status_code == 200
    with Session(module.engine) as db:
        db.get(module.AgentState, (project_id, "4")).output = "2차 개발 작업"
        db.merge(module.InterviewRoundResult(project_id=project_id, number=2, stage="4", output="2차 개발 작업"))
        db.commit()
    assert client.delete(rounds + "/1", headers=ORIGIN).status_code == 409
    assert client.delete(rounds + "/2", headers=ORIGIN).json() == {"number": 1}
    # Round 1 is the working round again with its own canvas, results and approval.
    assert client.get(path).json() == first_canvas
    assert [item["number"] for item in client.get(rounds).json()] == [1]
    with Session(module.engine) as db:
        assert db.get(module.AgentState, (project_id, "4")).output == "1차 개발 작업"
        plan = db.get(module.AgentState, (project_id, "3"))
        assert (plan.output, plan.approved) == ("1차 기획서", True)
        assert db.get(module.RoundCanvas, (project_id, 1)) is None
    assert client.get(rounds + "/2/results").json()["results"] == {}
    assert client.delete(rounds + "/1", headers=ORIGIN).status_code == 409


def test_calendar_lists_survey_responses_and_project_work(client):
    login(client)
    project = client.post("/api/projects", json={"name": "운영관리팀 · 11/10 · 정산 업무"}, headers=ORIGIN).json()
    project_id = project["id"]
    assert client.post(f"/api/projects/{project_id}/interview-rounds", headers=ORIGIN).status_code == 201
    with Session(module.engine) as db:
        db.add(module.SurveyDelivery(
            project_id=project_id, id="delivery-1", email="", clickup_list="", created=0,
            response="타임스탬프: 2026. 11. 10 오후 11:30:29\nQ02. 어느 부서 또는 팀에 소속되어 있나요?: 운영관리팀\n"
                     "Q08. 현재 가장 개선하고 싶은 업무 한 가지는 무엇인가요?: 정산 업무"))
        db.commit()
    november = client.get("/api/calendar?month=2026-11").json()
    survey = [{k: v for k, v in event.items() if k != "key"} for event in november["events"] if event["kind"] == "survey"]
    # A response is listed on the day it was submitted.
    assert survey == [{"day": "2026-11-10", "time": "23:30", "project_id": project_id,
                       "project": "운영관리팀 · 11/10 · 정산 업무", "team": "운영관리팀",
                       "kind": "survey", "label": "사전 설문 응답 · 정산 업무"}]
    current = client.get("/api/calendar").json()["events"]
    started = [event for event in current if event["kind"] == "round"]
    assert [(event["label"], event["team"]) for event in started] == [("2차 인터뷰 회차 시작", "운영관리팀")]
    assert client.get("/api/calendar?month=2026").status_code == 422
    # The dashboard reads the same work per project, newest first, and the flow of the current round.
    latest = client.get(f"/api/projects/{project_id}/activity").json()
    assert [event["kind"] for event in latest] == ["round", "survey"]
    view = client.get(f"/api/projects/{project_id}").json()
    assert [step["id"] for step in view["steps"]] == ["survey", "0", "interview", "1", "2", "3", "r", "approve", "4", "p"]
    assert [step["status"] for step in view["steps"]][:2] == ["next", "waiting"]
    with Session(module.engine) as db:
        db.add(module.Attachment(id="s1", project_id=project_id, kind="survey", filename="a.txt", size=1, content=b"a"))
        db.add(module.Attachment(id="a1", project_id=project_id, kind="audio", filename="a.mp3", size=1, content=b"a"))
        db.add(module.InterviewRoundFile(attachment_id="a1", number=2))
        db.add(module.AgentState(project_id=project_id, stage="1", instructions="분석", output="결과"))
        db.commit()
    view = client.get(f"/api/projects/{project_id}").json()
    statuses = {step["id"]: step["status"] for step in view["steps"]}
    assert (statuses["survey"], statuses["0"], statuses["interview"], statuses["1"]) == ("done", "next", "waiting", "done")
    assert view["recordings_to_transcribe"] == 1
    # Every round keeps its own flow. Round 1 was closed with nothing done, and round 2 is the current one.
    assert [item["number"] for item in view["rounds"]] == [1, 2]
    assert view["rounds"][1]["steps"] == view["steps"]
    first = {step["id"]: step["status"] for step in view["rounds"][0]["steps"]}
    assert (first["survey"], first["0"], first["1"]) == ("done", "next", "waiting")
    login(client, "b")
    assert client.get("/api/calendar?month=2026-11").json()["events"] == []


def test_app_can_be_opened_from_several_addresses(client, monkeypatch):
    login(client)
    monkeypatch.setenv("APP_ORIGIN", "http://localhost:8080, http://10.0.0.5:8080/")
    for origin in ("http://localhost:8080", "http://10.0.0.5:8080"):
        assert client.post("/api/projects", json={"name": "주소"}, headers={"Origin": origin}).status_code == 201
    assert client.post("/api/projects", json={"name": "주소"}, headers={"Origin": "http://10.0.0.9:8080"}).status_code == 403
    assert module.app_origins()[0] == "http://localhost:8080"


def test_development_tasks_follow_the_agent_result(client):
    login(client)
    project = client.post("/api/projects", json={"name": "개발 작업"}, headers=ORIGIN).json()
    path = f"/api/projects/{project['id']}/development-tasks"
    assert client.post(path + "/import", headers=ORIGIN).status_code == 409
    result = """## 2. 작업 목록

| ID | 제목 | 연결 요구사항 | 사용자 가치 | 우선순위 | 선행 작업 |
|---|---|---|---|---|---|
| `T-01` | 이벤트 최초 등록 | R-09 | 담당자가 대상을 지정한다. | P0 | `V-01` |
| `T-02` | 원본 대조 | R-10a | 검토자가 예외를 찾는다. | P1 | `T-01` |

| ID | 검증 과제 |
|---|---|
| `V-01` | 대표 사례 재현 |
"""
    with Session(module.engine) as db:
        db.add(module.AgentState(project_id=project["id"], stage="4", instructions="작업", output=result))
        db.commit()
    tasks = client.post(path + "/import", headers=ORIGIN).json()["development_tasks"]
    assert [(task["title"], task["priority"], task["status"], task["next_action"]) for task in tasks] == [
        ("T-01 이벤트 최초 등록", "high", "todo", "담당자가 대상을 지정한다."),
        ("T-02 원본 대조", "normal", "todo", "검토자가 예외를 찾는다.")]
    # A task the user already works on keeps its state, and importing again adds nothing twice.
    edited = {**tasks[0], "status": "active", "owner": "담당자"}
    assert client.put(f"{path}/{tasks[0]['id']}", json=edited, headers=ORIGIN).status_code == 200
    again = client.post(path + "/import", headers=ORIGIN).json()["development_tasks"]
    assert len(again) == 2 and again[0]["status"] == "active"
    with Session(module.engine) as db:
        db.get(module.AgentState, (project["id"], "4")).output = "표가 없는 결과"
        db.commit()
    assert client.post(path + "/import", headers=ORIGIN).status_code == 422


def test_earlier_round_can_be_resumed_and_run_again(client):
    login(client)
    project = client.post("/api/projects", json={"name": "회차 다시 진행"}, headers=ORIGIN).json()
    project_id = project["id"]
    path = f"/api/projects/{project_id}/workflow"
    rounds = f"/api/projects/{project_id}/interview-rounds"
    first_canvas = client.get(path).json()
    with Session(module.engine) as db:
        db.add(module.AgentState(project_id=project_id, stage="1", instructions="분석", output="1차 분석"))
        db.commit()
    assert client.post(rounds, headers=ORIGIN).status_code == 201
    second_canvas = {**first_canvas, "round_links": [{"source": "4", "target": "interview"}]}
    assert client.put(path, json=second_canvas, headers=ORIGIN).status_code == 200
    with Session(module.engine) as db:
        db.get(module.AgentState, (project_id, "1")).output = "2차 분석"
        db.commit()
    assert [(item["number"], item["working"]) for item in client.get(rounds).json()] == [(1, False), (2, True)]

    # Going back to round 1 keeps round 2 as a record and brings round 1's canvas and results back.
    assert client.post(rounds + "/1/resume", headers=ORIGIN).json() == {"number": 1}
    assert [(item["number"], item["working"]) for item in client.get(rounds).json()] == [(1, True), (2, False)]
    assert client.get(path).json() == first_canvas
    view = client.get(f"/api/projects/{project_id}").json()
    assert view["interview_round"] == 1 and [item["number"] for item in view["rounds"]] == [1, 2]
    with Session(module.engine) as db:
        assert db.get(module.AgentState, (project_id, "1")).output == "1차 분석"
        db.get(module.AgentState, (project_id, "1")).output = "1차 분석 다시"
        db.commit()
    kept = client.get(rounds + "/2/results").json()
    assert kept["results"] == {"1": "2차 분석"} and kept["workflow"]["round_links"] == second_canvas["round_links"]

    # Round 2 picks up where it was left, and round 1 keeps what was redone.
    assert client.post(rounds + "/2/resume", headers=ORIGIN).json() == {"number": 2}
    assert client.get(path).json()["round_links"] == second_canvas["round_links"]
    with Session(module.engine) as db:
        assert db.get(module.AgentState, (project_id, "1")).output == "2차 분석"
        assert db.get(module.WorkingRound, project_id) is None
    assert client.get(rounds + "/1/results").json()["results"] == {"1": "1차 분석 다시"}
    assert client.post(rounds + "/9/resume", headers=ORIGIN).status_code == 404


def test_screen_draft_with_small_format_slips_is_repaired():
    plan = module.PrototypePlan.model_validate({"screens": [
        {"title": "요청 목록", "layout": "list", "purpose": "요청 확인", "evidence": "기획서",
         "primary_action": "상세 보기", "requirement_ids": ["R-01"]},
        {"title": "요청 상세", "layout": "detail", "purpose": "요청 처리", "evidence": "기획서", "primary_action": "승인"},
    ]})
    draft = {"workspace_name": "요청 관리 " * 10, "visual_direction": "fancy", "screens": [
        # A changed title, a short row, a long cell, a button to a missing screen and empty sections.
        {"title": "요청 관리 목록", "description": "처리할 요청", "layout": "list", "sections": [],
         "columns": ["요청", "상태"], "rows": [["정산 오류"], ["가" * 200, "접수", "여분"]],
         "actions": [{"label": "상세 보기", "target": 1}, {"label": "없는 화면", "target": 7}],
         "requirements": [{"id": "R-01", "where": "요청 열", "target": "column-0"},
                          {"id": "R-02", "where": "버튼", "target": "어딘가"}]},
        {"title": "요청 상세", "description": "", "layout": "form", "sections": ["요청자 · 홍길동"],
         "columns": ["쓸모없는 열"], "rows": [["값"]], "actions": []},
    ]}
    fixed = module.repaired_prototype(module.json.dumps(draft, ensure_ascii=False), plan)
    first, second = fixed.screens
    assert (first.title, first.layout, second.layout) == ("요청 목록", "list", "detail")
    assert first.rows == [["정산 오류", ""], ["가" * 140, "접수"]]
    assert [action.target for action in first.actions] == [1] and first.sections == ["상세 보기"]
    assert (second.description, second.columns, second.rows) == ("요청 처리", [], [])
    assert len(fixed.workspace_name) <= 32 and fixed.visual_direction is None
    assert [(item.id, item.target) for item in first.requirements] == [("R-01", "column-0"), ("R-02", "screen")]

    # Richer parts: well-formed ones stay, broken or misplaced ones are dropped without failing the draft.
    rich_plan = module.PrototypePlan.model_validate({"screens": [
        {"title": "현황", "layout": "dashboard", "purpose": "현황 확인", "evidence": "기획서", "primary_action": "상세"},
        {"title": "등록", "layout": "form", "purpose": "등록", "evidence": "기획서", "primary_action": "저장"},
    ]})
    rich = module.repaired_prototype(module.json.dumps({"screens": [
        {"title": "현황", "description": "이번 달 현황", "layout": "dashboard", "sections": ["요약"],
         "columns": ["항목", "상태"], "rows": [["전기", "완료"]], "status_column": 1, "tabs": ["전체", "내 담당"],
         "filters": ["기간"], "notice": {"tone": "warning", "text": "마감이 3일 남았습니다."},
         "chart": {"title": "월별 건수(예시)", "type": "pie", "unit": "건",
                   "points": [{"label": "9월", "value": 12}, {"label": "10월", "value": "많음"}, {"label": "11월", "value": 18}]},
         "steps": {"items": ["하나"], "current": 0}, "fields": [{"label": "쓸모없음"}]},
        {"title": "등록", "description": "항목 등록", "layout": "form", "sections": ["항목"], "status_column": 3,
         "fields": [{"label": "항목", "type": "select", "options": ["전기", "수도"], "required": True},
                    {"label": "금액", "type": "money"}, {"type": "text"}],
         "steps": {"items": ["입력", "확인", "완료"], "current": 9},
         "chart": {"title": "폼에는 차트 없음", "points": [{"label": "a", "value": 1}, {"label": "b", "value": 2}]},
         "timeline": [{"label": "등록", "detail": "담당자가 등록"}, {"detail": "이름 없음"}]},
    ]}, ensure_ascii=False), rich_plan)
    board, form = rich.screens
    assert (board.tabs, board.filters, board.status_column) == (["전체", "내 담당"], ["기간"], 1)
    assert board.notice.tone == "warning" and board.steps is None and board.fields == []
    assert (board.chart.type, [point.value for point in board.chart.points]) == ("bar", [12, 18])
    assert [(field.label, field.type, field.required) for field in form.fields] == [
        ("항목", "select", True), ("금액", "text", False)]
    assert (form.steps.current, form.chart, form.status_column) == (0, None, None)
    assert [item.label for item in form.timeline] == ["등록"]
    # A dashboard's cards: malformed ones are dropped, and the grid replaces the single wide chart.
    cards = module.repaired_prototype(module.json.dumps({"screens": [
        {"title": "현황", "description": "현황", "layout": "dashboard", "sections": ["요약"],
         "metrics": [{"label": "전체", "value": "200건", "context": "예시", "delta": "지난 반기보다 12건 적음"}],
         "chart": {"title": "월별", "points": [{"label": "a", "value": 1}, {"label": "b", "value": 2}]},
         "panels": [{"title": "종류별", "type": "donut", "unit": "건", "items": [{"label": "상용", "value": 120}, {"label": "무료", "value": 80}]},
                    {"title": "확인할 항목", "type": "list", "items": [{"label": "7-Zip", "note": "대기"}, {"label": "한글", "note": "대기", "value": "x"}]},
                    {"title": "하나뿐", "type": "rank", "items": [{"label": "a", "value": 1}]},
                    {"title": "모르는 종류", "type": "pie", "items": [{"label": "a", "value": 1}, {"label": "b", "value": -2}]}]},
        {"title": "등록", "description": "등록", "layout": "form", "sections": ["항목"],
         "panels": [{"title": "폼에는 없음", "items": [{"label": "a", "value": 1}, {"label": "b", "value": 2}]}]},
    ]}, ensure_ascii=False), rich_plan)
    assert [(panel.title, panel.type, [item.value for item in panel.items]) for panel in cards.screens[0].panels] == [
        ("종류별", "donut", [120, 80]), ("확인할 항목", "list", [0, 0]), ("모르는 종류", "rank", [1, 0])]
    assert cards.screens[0].chart is None and cards.screens[0].metrics[0].delta == "지난 반기보다 12건 적음"
    assert cards.screens[1].panels == []
    with pytest.raises(ValueError):
        module.repaired_prototype(module.json.dumps({"screens": draft["screens"][:1]}), plan)


def test_reference_pictures_come_only_from_public_addresses_in_the_notes(monkeypatch):
    # Addresses on this machine or the office network are never opened.
    assert not module.public_web_address("http://127.0.0.1:8000/api/health")
    assert not module.public_web_address("http://10.10.49.252/ai-engineering")
    assert not module.public_web_address("file:///etc/hosts")
    assert not module.public_web_address("https://user:pw@example.com/")
    monkeypatch.setattr(module, "capture_browser", lambda: None)
    assert module.capture_reference_pages(["https://example.com/"]) == []


def test_a_running_node_can_be_stopped_without_saving(client, monkeypatch):
    login(client)
    project_id = client.post("/api/projects", json={"name": "멈추기", "description": "설명"}, headers=ORIGIN).json()["id"]
    # Nothing is running, so there is nothing to stop.
    assert client.post(f"/api/projects/{project_id}/agents/3/stop", headers=ORIGIN).status_code == 409
    run = (project_id, "3")
    module.active_agent_runs.add(run)
    module.agent_run_context.run = run
    try:
        assert client.post(f"/api/projects/{project_id}/agents/3/stop", headers=ORIGIN).json() == {"stopped": True}
        # The AI command of a stopped run is not started again, and the run ends with the stop message.
        with pytest.raises(module.HTTPException) as stopped:
            module.agent_subprocess(["true"], input="", timeout=5)
        assert stopped.value.status_code == 409 and stopped.value.detail == module.RUN_STOPPED
    finally:
        module.agent_run_context.run = None
        module.active_agent_runs.discard(run)
        module.stopped_agent_runs.discard(run)


def test_every_agent_has_role_skills_in_its_guide_and_the_catalog():
    assert set(module.ROLE_SKILLS) == set(module.BASE_AGENT_GUIDES)
    catalog = module.workflow_skill_catalog()
    names = [name for skills in module.ROLE_SKILLS.values() for name in skills]
    assert len(names) == len(set(names))
    for stage, skills in module.ROLE_SKILLS.items():
        guide = module.AGENT_GUIDES[stage]
        assert guide.startswith(module.BASE_AGENT_GUIDES[stage].rstrip())
        assert len(skills) >= 2 and all(f"- {name}: {text}" in guide and catalog[name] == text
                                        for name, text in skills.items())
    # The development task table that the dashboard reads stays in the guide.
    assert "T-01" in module.AGENT_GUIDES["4"] and catalog["research-synthesis"] == module.BASE_AGENT_GUIDES["1"].strip()


def test_plan_and_prototype_go_to_one_clickup_doc_per_project(client, monkeypatch):
    import io

    login(client)
    project_id = client.post("/api/projects", json={"name": "정산 자동화", "description": "설명"}, headers=ORIGIN).json()["id"]
    draft = {"screens": [{"title": "목록", "description": "정산 건을 본다", "actions": [{"label": "등록", "target": 0}],
                          "requirements": [{"id": "R-01", "request": "정산 건 조회"}]}], "plan_items": {}}
    with Session(module.engine) as db:
        db.add(module.AgentState(project_id=project_id, stage="3", instructions="", output="# 기획서\n내용"))
        db.add(module.AgentState(project_id=project_id, stage="p", instructions="", output=json.dumps(draft, ensure_ascii=False)))
        db.commit()
    # Without the folder settings nothing is sent.
    assert client.get(f"/api/projects/{project_id}/clickup-exports").json()["plan"]["ready"] is False
    assert client.post(f"/api/projects/{project_id}/clickup-exports/plan", headers=ORIGIN).status_code == 409
    monkeypatch.setenv("AX_CLICKUP_TOKEN", "test-token")
    monkeypatch.setenv("AX_CLICKUP_WORKSPACE", "123")
    monkeypatch.setenv("AX_CLICKUP_PLAN_FOLDER", "77")
    monkeypatch.setenv("AX_CLICKUP_PROTOTYPE_FOLDER", "88")
    calls = []

    def open_request(request, timeout):
        path = request.full_url.removeprefix("https://api.clickup.com/api/")
        body = request.data if path.endswith("/attachment") else json.loads(request.data or b"null")
        calls.append((request.get_method(), path, body))
        reply = {"GET v2/folder/88/list": {"lists": []}, "POST v2/list/L1/task": {"id": "T1"},
                 "POST v2/task/T1/attachment": {"url": "https://files.example/screen-1.png"}}.get(request.get_method() + " " + path, {"id": "L1" if "list" in path else "D1" if path.endswith("/docs") else "P1"})
        return io.BytesIO(json.dumps(reply).encode())

    monkeypatch.setattr(module, "build_opener", lambda *args: SimpleNamespace(open=open_request))
    monkeypatch.setattr(module, "capture_prototype", lambda project, count: [b"png"] * count)
    module.run_clickup_export(project_id, "plan")
    assert calls == [
        ("POST", "v3/workspaces/123/docs", {"name": "정산 자동화", "parent": {"id": "77", "type": 5}, "create_page": False}),
        ("POST", "v3/workspaces/123/docs/D1/pages", {"name": "AX 기획서", "content": "# 기획서\n내용", "content_format": "text/md"}),
    ]
    # A new result replaces the same page instead of making another doc.
    calls.clear()
    module.run_clickup_export(project_id, "plan")
    assert [(method, path) for method, path, _ in calls] == [("PUT", "v3/workspaces/123/docs/D1/pages/P1")]
    assert calls[0][2]["content_edit_mode"] == "replace"
    calls.clear()
    module.run_clickup_export(project_id, "prototype")
    assert [(method, path) for method, path, _ in calls] == [
        ("GET", "v2/folder/88/list"), ("POST", "v2/folder/88/list"), ("POST", "v2/list/L1/task"),
        ("PUT", "v2/task/T1"),  # the holder task is archived so it never shows up as a to-do
        ("POST", "v2/task/T1/attachment"), ("POST", "v3/workspaces/123/docs"), ("POST", "v3/workspaces/123/docs/D1/pages"),
        ("PUT", "v3/workspaces/123/docs/D1/pages/P1")]
    assert calls[3][2] == {"archived": True} and calls[5][2]["parent"] == {"id": "88", "type": 5}
    page = calls[6][2]["content"]
    # The two results point at each other: the draft links to the plan, and the plan page is refreshed with a link to the draft.
    link = "https://app.clickup.com/123/v/dc/D1/P1"
    assert page.endswith(f"**관련 문서**\n\n[→ AX 기획서 보기]({link})")
    assert calls[7][2]["content"] == f"# 기획서\n내용\n\n---\n\n**관련 문서**\n\n[→ 화면 시안 보기]({link})"
    assert "## 1. 목록" in page and "![목록](https://files.example/screen-1.png)" in page and "- R-01 — 정산 건 조회" in page
    exports = client.get(f"/api/projects/{project_id}/clickup-exports").json()
    assert exports["plan"] == {**exports["plan"], "ready": True, "status": "done", "url": "https://app.clickup.com/123/v/dc/D1/P1"}
    assert exports["prototype"]["status"] == "done"
    # With a second interview round each round keeps its own page: the page used so far becomes the round in work,
    # and the earlier round's saved plan gets a page of its own, once.
    with Session(module.engine) as db:
        db.add_all([module.InterviewRound(project_id=project_id, number=1), module.InterviewRound(project_id=project_id, number=2),
                    module.InterviewRoundResult(project_id=project_id, number=1, stage="3", output="# 1회차 기획서")])
        db.commit()
    for _ in range(2):
        calls.clear()
        module.run_clickup_export(project_id, "plan")
        plan_calls = [(method, path, body.get("name")) for method, path, body in calls if "D1/pages" in path and body.get("name", "").startswith("AX")]
        assert plan_calls[0] == ("PUT", "v3/workspaces/123/docs/D1/pages/P1", "AX 기획서 · 2회차")
        assert ("POST", "v3/workspaces/123/docs/D1/pages", "AX 기획서 · 1회차") in plan_calls or _ == 1
        assert len([call for call in plan_calls if call[0] == "POST"]) == (1 if _ == 0 else 0)


def test_projects_made_from_a_survey_response_start_with_the_team_workflow(client, monkeypatch):
    workflow = module.intake_workflow()
    assert module.validate_workflow_definition(workflow) == {
        ("survey", "1"), ("interview", "1"), ("5", "1"), ("1", "select"), ("select", "2"), ("select", "3"), ("2", "3"),
        ("3", "r"), ("r", "approve"), ("approve", "4"), ("approve", "p")}
    assert workflow.selection_node is True and workflow.prototype_feedback is False and set(workflow.positions) == {
        "survey", "0", "interview", "5", "1", "select", "2", "3", "r", "approve", "4", "p"}
    # A response that makes a new project saves this workflow for it; the receiving project keeps its own.
    login(client)
    project_id = client.post("/api/projects", json={"name": "수신", "description": "설명"}, headers=ORIGIN).json()["id"]
    made = []

    def run_agent(target, stage, actor, db, **_):
        made.append(module.workflow_definition(db, target))
        raise module.HTTPException(409, "중단")

    monkeypatch.setattr(module, "run_agent", run_agent)
    with Session(module.engine) as db:
        db.add(module.SurveyIntake(project_id=project_id, delivery_id="job-1", name="새 응답"))
        db.flush()
        job = SimpleNamespace(project_id=project_id, id="job-1", generation="pending", response="응답")
        module.process_survey_delivery(db, job, db.get(module.Project, project_id), None)
        assert made == [workflow]
        assert module.workflow_definition(db, project_id) == module.with_selection(module.interview_workflow_template(), 352, -95)
        # A project with no saved canvas, made before the node existed, still reads the old default.
        db.delete(db.get(module.ProjectWorkflow, project_id))
        db.flush()
        assert module.workflow_definition(db, project_id).selection_node is None


def test_development_tasks_become_one_clickup_list_per_project(client, monkeypatch):
    import io

    login(client)
    project_id = client.post("/api/projects", json={"name": "운영관리팀 · 11/5 · 사옥 관리", "description": "설명"}, headers=ORIGIN).json()["id"]
    with Session(module.engine) as db:
        db.add(module.AgentState(project_id=project_id, stage="3", instructions="", output="## 1. 요약\n\n공과금 **등록**을 줄인다. [F-11, F-12]\n\n| 표 |"))
        for number, (title, priority) in enumerate((("T-01 등록 화면", "high"), ("T-02 대조", ""))):
            db.add(module.DevelopmentTask(id=f"task-{number}", project_id=project_id, title=title, status="todo", owner="", next_action="결과 " + title))
            if priority:
                db.add(module.DevelopmentTaskPriority(task_id=f"task-{number}", priority=priority))
        db.commit()
    for key, value in (("AX_CLICKUP_TOKEN", "t"), ("AX_CLICKUP_WORKSPACE", "123"), ("AX_CLICKUP_TASKS_FOLDER", "99")):
        monkeypatch.setenv(key, value)
    calls = []

    def open_request(request, timeout):
        path = request.full_url.removeprefix("https://api.clickup.com/api/")
        calls.append((request.get_method(), path, json.loads(request.data or b"null")))
        reply = {"GET v2/folder/99/list": {"lists": [{"id": "X", "name": "다른 프로젝트"}]}, "POST v2/folder/99/list": {"id": "L9"},
                 # T-02 is already a to-do that someone renamed and moved along.
                 "GET v2/list/L9/task?include_closed=true&page=0": {"tasks": [{"id": "c2", "name": "T-02 옛 제목"}], "last_page": True}}
        return io.BytesIO(json.dumps(reply.get(request.get_method() + " " + path, {})).encode())

    monkeypatch.setattr(module, "build_opener", lambda *args: SimpleNamespace(open=open_request))
    module.run_clickup_export(project_id, "tasks")
    assert [(method, path) for method, path, _ in calls] == [
        ("GET", "v2/folder/99/list"), ("POST", "v2/folder/99/list"), ("PUT", "v2/list/L9"),
        ("GET", "v2/list/L9/task?include_closed=true&page=0"), ("POST", "v2/list/L9/task"), ("PUT", "v2/task/c2")]
    assert calls[1][2] == {"name": "운영관리팀 · 11/5 · 사옥 관리"}
    about = calls[2][2]["markdown_content"]
    assert "**요약** 공과금 등록을 줄인다." in about and "**개발 작업** 2개 (높음 1 · 보통 0 · 낮음 0)" in about
    assert calls[4][2] == {"name": "T-01 등록 화면", "markdown_description": "**기대 결과**\n\n결과 T-01 등록 화면", "priority": 2}
    # An existing to-do only gets its title and description refreshed.
    assert calls[5][2] == {"name": "T-02 대조", "markdown_content": "**기대 결과**\n\n결과 T-02 대조"}
    assert client.get(f"/api/projects/{project_id}/clickup-exports").json()["tasks"]["url"] == "https://app.clickup.com/123/v/li/L9"


def test_delivery_addresses_come_from_env_and_stay_off_the_screen(client, monkeypatch):
    login(client)
    project_id = client.post("/api/projects", json={"name": "기본값", "description": "설명"}, headers=ORIGIN).json()["id"]
    path = f"/api/projects/{project_id}/survey-automation"
    assert client.get(path).json()["destinations"] == {"mail": False, "clickup": False, "responses": False}
    # An older project saved its own addresses. They still work when .env has none.
    own = "https://app.clickup.com/1/v/dc/d-9/p-9"
    assert client.put(path, json={"enabled": False, "destinations_only": True, "email": "own@example.test", "clickup_doc": own},
                      headers=ORIGIN).status_code == 200
    # Saving from the screen sends no addresses and leaves the saved ones alone.
    assert client.put(path, json={"enabled": False, "destinations_only": True}, headers=ORIGIN).status_code == 200
    with Session(module.engine) as db:
        target = module.survey_destinations(db, project_id)
        assert (target.email, target.doc, target.answers) == ("own@example.test", own, "")
    page, answers = "https://app.clickup.com/1/v/dc/d-1/p-1", "https://app.clickup.com/1/v/dc/d-1/p-2"
    monkeypatch.setenv("AX_SURVEY_EMAIL", "team@example.test")
    monkeypatch.setenv("AX_CLICKUP_INTERVIEW_PAGE", page)
    monkeypatch.setenv("AX_CLICKUP_RESPONSE_PAGE", answers)
    # .env decides once it names a value.
    with Session(module.engine) as db:
        target = module.survey_destinations(db, project_id)
        assert (target.email, target.doc, target.answers, target.clickup_list) == ("team@example.test", page, answers, "")
    status = client.get(path)
    assert status.json()["destinations"] == {"mail": True, "clickup": True, "responses": True}
    assert all(secret not in status.text for secret in ("team@example.test", "own@example.test", page, answers, own))
    monkeypatch.setenv("AX_CLICKUP_INTERVIEW_PAGE", "https://example.test/not-clickup")
    with Session(module.engine) as db:
        assert module.survey_destinations(db, project_id).doc == own
    # The same goes for the Google client: with it in .env the screen has nothing to ask for.
    assert client.get(f"/api/projects/{project_id}/google-survey").json()["oauth_managed"] is False
    monkeypatch.setenv("AX_GOOGLE_CLIENT_ID", "id.apps.googleusercontent.com")
    monkeypatch.setenv("AX_GOOGLE_CLIENT_SECRET", "secret")
    assert client.get(f"/api/projects/{project_id}/google-survey").json()["oauth_managed"] is True


def test_server_takes_over_new_survey_responses_without_handling_old_ones(client, monkeypatch):
    login(client)
    old = client.post("/api/projects", json={"name": "예전 담당", "description": "설명"}, headers=ORIGIN).json()["id"]
    with Session(module.engine) as db:
        db.add(module.Organization(id=module.LOCAL_ORG_ID, name="로컬"))
        db.add(module.GoogleSurveyLink(project_id=old, sheet_id="sheet", tab="tab", code=None, refresh_token="token"))
        db.add(module.SharedGoogleSurvey(id=1, sheet_id="sheet", tab="tab", refresh_token="token"))
        db.add(module.SurveyAutomation(project_id=old, enabled=True, source="old", baseline="[]"))
        db.add(module.SharedSurveyAutomationOwner(sheet_id="sheet", tab="tab", project_id=old))
        db.commit()
        # Nothing changes until .env asks for it.
        module.ensure_survey_intake(db)
        assert db.get(module.Project, module.SURVEY_INTAKE_PROJECT) is None
    monkeypatch.setenv("AX_SURVEY_AUTO", "true")
    monkeypatch.setenv("AX_GOOGLE_CLIENT_ID", "id.apps.googleusercontent.com")
    monkeypatch.setenv("AX_GOOGLE_CLIENT_SECRET", "secret")
    with Session(module.engine) as db:
        module.ensure_survey_intake(db)
        module.ensure_survey_intake(db)  # running again changes nothing
        config = db.get(module.SurveyAutomation, module.SURVEY_INTAKE_PROJECT)
        assert (config.enabled, config.source) == (True, "")
        assert db.get(module.SharedSurveyAutomationOwner, ("sheet", "tab")).project_id == module.SURVEY_INTAKE_PROJECT
        assert db.get(module.SurveyAutomation, old).enabled is False
    # The project that keeps the records is not one of the user's projects.
    assert [project["name"] for project in client.get("/api/projects").json()] == ["예전 담당"]
    # The first check only notes what is already in the sheet. A response that arrives later is handled.
    handled = []
    monkeypatch.setattr(module, "process_survey_delivery", lambda db, job, project, actor: handled.append(job.response))
    monkeypatch.setattr(module, "LOCAL_ORG_ID", module.LOCAL_ORG_ID)
    headers = ["타임스탬프", "업무"]
    projects = {module.SURVEY_INTAKE_PROJECT: None}
    module.sync_survey_rows([headers, ["1", "예전 응답"]], projects, "sheet", "tab", module.Event())
    assert handled == []
    module.sync_survey_rows([headers, ["1", "예전 응답"], ["2", "새 응답"]], projects, "sheet", "tab", module.Event())
    assert handled == ["타임스탬프: 2\n업무: 새 응답"]
    # Turning it off in .env stops it.
    monkeypatch.setenv("AX_SURVEY_AUTO", "false")
    with Session(module.engine) as db:
        module.ensure_survey_intake(db)
        assert db.get(module.SurveyAutomation, module.SURVEY_INTAKE_PROJECT).enabled is False
        assert db.get(module.SharedSurveyAutomationOwner, ("sheet", "tab")) is None


def test_project_list_knows_when_each_project_came_in(client):
    login(client)
    first = client.post("/api/projects", json={"name": "먼저", "description": "설명"}, headers=ORIGIN).json()
    second = client.post("/api/projects", json={"name": "나중", "description": "설명"}, headers=ORIGIN).json()
    assert 0 < first["created"] <= second["created"]
    # An older project without a record falls back to its first logged activity.
    with Session(module.engine) as db:
        db.execute(module.delete(module.ProjectCreated).where(module.ProjectCreated.project_id == first["id"]))
        db.add(module.ProjectEvent(project_id=first["id"], kind="run", label="실행", at=1000.0))
        db.commit()
    listed = {project["name"]: project["created"] for project in client.get("/api/projects").json()}
    assert listed["먼저"] == 1000.0 and listed["나중"] == second["created"]
    assert client.delete(f"/api/projects/{second['id']}", headers=ORIGIN).status_code == 200


def test_survey_summaries_show_what_each_project_asks_for(client):
    login(client)
    project_id = client.post("/api/projects", json={"name": "운영관리팀 · 11/5 · 사옥 관리", "description": "설명"}, headers=ORIGIN).json()["id"]
    client.post("/api/projects", json={"name": "설문 없음", "description": "설명"}, headers=ORIGIN)
    response = ("타임스탬프: 2026. 11. 5\nQ02. 어느 부서 또는 팀에 소속되어 있나요?: 운영관리팀\n"
                "Q08. 현재 가장 개선하고 싶은 업무 한 가지는 무엇인가요?: 공과금 자료 취합\n자료가 여러 곳에 있음\n"
                "Q12. 그 업무에서 특히 불편한 점은 무엇인가요?: 손으로 옮겨 적음\nQ17. 이 업무는 언제쯤 개선되면 좋을까요?: 1개월 이내\n"
                "Q19. 후속 인터뷰 참여자\n\n이름과 소속을 적어주세요.: 없음")
    with Session(module.engine) as db:
        db.add(module.Attachment(project_id=project_id, kind="survey", filename="응답.txt", size=1, content=response.encode()))
        db.commit()
    (item,) = client.get("/api/survey-summaries").json()
    assert item == {"id": project_id, "name": "운영관리팀 · 11/5 · 사옥 관리", "summary": "", "pending": False, "responses": 1,
                    "team": "운영관리팀", "wants": "공과금 자료 취합 자료가 여러 곳에 있음", "pain": "손으로 옮겨 적음",
                    "change": "", "feature": "", "when": "1개월 이내"}
    # A saved summary is returned as long as the response it was written for has not changed.
    with Session(module.engine) as db:
        import hashlib
        db.add(module.SurveySummary(project_id=project_id, digest=hashlib.sha256((module.SURVEY_SUMMARY_PROMPT + response).encode()).hexdigest(),
                                     text="자료 취합 자동화를 원합니다."))
        db.commit()
    assert client.get("/api/survey-summaries").json()[0]["summary"] == "자료 취합 자동화를 원합니다."


def test_calendar_shows_the_day_asked_for_the_in_person_interview(client):
    from datetime import date, datetime
    sent = datetime(2026, 11, 11, 13, 42)
    wish = module.interview_wish_dates
    assert wish("11월 16일 ( 월 )", sent) == [(date(2026, 11, 16), "")]
    assert wish("2026-11-20 오후 2시 30분", sent) == [(date(2026, 11, 20), "14:30")]
    assert wish("11/18 또는 11/19 10:00", sent) == [(date(2026, 11, 18), "10:00"), (date(2026, 11, 19), "10:00")]
    assert wish("1월 5일", sent) == [(date(2027, 1, 5), "")]
    assert wish("미정", sent) == wish("평일 언제나 가능합니다.", sent) == wish("13월 40일", sent) == []
    login(client)
    project_id = client.post("/api/projects", json={"name": "AI그룹 · 11/11 · 대시보드", "description": "설명"}, headers=ORIGIN).json()["id"]
    response = "타임스탬프: 2026. 11. 11 오후 1:42:14\nQ02. 어느 부서 또는 팀에 소속되어 있나요?: AI그룹\nQ20. 대면 인터뷰 희망날짜를 적어주세요.\n: 11월 16일 ( 월 )"
    with Session(module.engine) as db:
        db.add(module.Attachment(project_id=project_id, kind="survey", filename="응답.txt", size=1, content=response.encode()))
        db.commit()
    events = [{k: v for k, v in event.items() if k != "key"} for event in client.get("/api/calendar?month=2026-11").json()["events"] if event["kind"] == "interview"]
    assert events == [{"day": "2026-11-16", "time": "", "project_id": project_id, "project": "AI그룹 · 11/11 · 대시보드",
                       "team": "AI그룹", "kind": "interview", "label": "대면 인터뷰 희망일 · 11월 16일 ( 월 )"}]


def test_database_is_copied_once_a_day_and_old_copies_are_dropped(client, tmp_path, monkeypatch):
    import sqlite3
    if module.engine.url.get_backend_name() != "sqlite":
        pytest.skip("the file copy is for the single-file database")
    login(client)
    client.post("/api/projects", json={"name": "백업 확인", "description": "설명"}, headers=ORIGIN)
    folder = tmp_path / "copies"
    monkeypatch.setenv("AX_BACKUP_DIR", str(folder))
    monkeypatch.setenv("AX_BACKUP_KEEP", "2")
    for day in ("20260101", "20260102", "20260103"):
        folder.mkdir(exist_ok=True)
        (folder / f"test-{day}.db").write_bytes(b"old")
    copy = module.backup_database()
    assert copy == module.backup_database()  # the same day makes no second copy
    # The copy opens as a database and holds the project.
    assert sqlite3.connect(copy).execute("select name from projects").fetchall() == [("백업 확인",)]
    assert sorted(path.name for path in folder.iterdir()) == ["test-20260103.db", copy.name]


def test_questionnaire_page_opens_with_the_survey_summary(client, monkeypatch):
    block = module.survey_summary_block("경비 작성 자동화를 원합니다. 같은 내용을 반복 입력해야 합니다.")
    assert block == "## 설문 응답 요약\n\n**경비 작성 자동화를 원합니다.**\n\n같은 내용을 반복 입력해야 합니다.\n\n---\n\n"
    assert module.survey_summary_block("") == ""
    login(client)
    project_id = client.post("/api/projects", json={"name": "요약", "description": "설명"}, headers=ORIGIN).json()["id"]
    written = []
    monkeypatch.setattr(module, "write_survey_summary", lambda text: written.append(text) or "이 사람은 자동화를 원합니다. 손이 많이 갑니다.")
    with Session(module.engine) as db:
        # Nothing is written where the model is not available.
        assert module.response_summary(db, "Q08. 업무: 경비", project_id) == "" and not written
        monkeypatch.setattr(module, "LOCAL", True)
        monkeypatch.setenv("AX_CODEX_ENABLED", "true")
        assert module.response_summary(db, "Q08. 업무: 경비", project_id) == "자동화를 원합니다. 손이 많이 갑니다."
        db.commit()
        # The saved summary is used again for the same response and rewritten for a different one.
        assert module.response_summary(db, "Q08. 업무: 경비", project_id) == "자동화를 원합니다. 손이 많이 갑니다."
        assert len(written) == 1
        module.response_summary(db, "Q08. 업무: 보고", project_id)
        assert len(written) == 2


def test_survey_page_takes_responses_the_way_google_forms_did(client, monkeypatch):
    form = client.get("/api/survey-form").json()
    questions = [question for section in form["sections"] for question in section["questions"]]
    assert len(questions) == 40 and [question["id"] for question in questions][:4] == ["Q01", "Q02", "Q04", "Q05"]
    def pick(question):
        return question["options"][:1] if question["type"] == "multi" else question["options"][0] if question["type"] == "single" else "답 " + question["id"]
    answers = {question["id"]: pick(question) for question in questions}
    answers["Q13"] = "새로운 프로그램이나 자동화 기능이 필요해요."
    answers["Q12"] = ["같은 내용을 반복해서 입력하거나 복사해야 해요.", "직접 적은 불편"]
    answers["Q20"] = "11월 20일"
    # A required question left empty, an unknown choice and too many choices are refused.
    for broken in ({**answers, "Q02": " "}, {**answers, "Q10": "없는 선택지"},
                   {**answers, "Q12": ["a", "b"]}, {**answers, "Q12": answers["Q12"] + next(question for question in questions if question["id"] == "Q12")["options"][1:4]}):
        assert client.post("/api/survey-form/responses", json={"answers": broken}, headers=ORIGIN).status_code == 422
    assert client.post("/api/survey-form/responses", json={"answers": answers}).status_code == 403  # another site cannot post
    assert client.post("/api/survey-form/responses", json={"answers": answers}, headers=ORIGIN).status_code == 201
    with Session(module.engine) as db:
        (saved,) = db.scalars(module.select(module.SurveyResponse))
        kept = json.loads(saved.answers)
        # The sections that the Q13 answer skips are not stored, even though answers for them were sent.
        assert "B01" in kept and "B02" in kept and not {"A01", "A02", "M01", "M02", "M03"} & kept.keys()
        headers, row = module.survey_response_rows(kept, saved.submitted)
        assert headers[:3] == ["타임스탬프", "Q01. 이번 설문은 누구의 의견을 기준으로 답변하시나요?", "Q02. 어느 부서 또는 팀에 소속되어 있나요?"]
        assert "업무를 더 편리하게 하기 위해 어떤 기능이 있으면 좋을까요?" in headers
        assert module.survey_submitted_at(row[0]) is not None
        text = "\n".join(f"{title}: {answer}" for title, answer in zip(headers, row))
        assert module.survey_response_team(module.survey_response_items(text)) == "답 Q02"
        # Without the automatic intake switched on nothing is queued.
        assert db.scalar(module.select(module.func.count()).select_from(module.SurveyDelivery)) == 0
    login(client)
    summary = client.get("/api/survey-form/summary").json()
    assert summary["total"] == 1 and summary["sources"] == {"form": 1, "google": 0}
    by_id = {question["id"]: question for section in summary["sections"] for question in section["questions"]}
    assert by_id["Q12"]["options"][0]["count"] == 1 and by_id["Q12"]["other"] == ["직접 적은 불편"] and by_id["Q12"]["options"][-1] == {"label": "기타", "count": 1}
    assert by_id["Q02"]["answers"] == ["답 Q02"] and by_id["A01"]["answered"] == 0
    # Responses gathered with Google Forms are copied in once, with the page suffix of a choice removed.
    sheet = [["타임스탬프", "Q02. 어느 부서 또는 팀에 소속되어 있나요?", "Q13. 이 업무의 불편을 줄이기 위해 어떤 방식이 가장 적합하다고 생각하시나요?",
              "Q12. 그 업무에서 특히 불편한 점은 무엇인가요?", "Q20. 대면 인터뷰 희망날짜를 적어주세요. \n", "업무를 더 편리하게 하기 위해 어떤 기능이 있으면 좋을까요?"],
             ["2026. 11. 13 오전 11:42:44", "DB기술연구1팀", "아직 잘 모르겠어요. → 5페이지 · 기대 효과 및 후속 참여",
              "실수나 누락 때문에 다시 작업해야 해요., 손이 많이 감, 번거로움", "미정", "자동 정리"]]
    with Session(module.engine) as db:
        assert module.import_google_responses(db, sheet) == 1 and module.import_google_responses(db, sheet) == 0
        db.commit()
        copied = json.loads(db.scalar(module.select(module.SurveyResponse.answers).where(module.SurveyResponse.source == "google")))
    assert copied == {"Q02": "DB기술연구1팀", "Q13": "아직 잘 모르겠어요.", "Q20": "미정", "B02": "자동 정리",
                      "Q12": ["실수나 누락 때문에 다시 작업해야 해요.", "손이 많이 감, 번거로움"]}
    assert client.get("/api/survey-form/summary").json()["sources"] == {"form": 1, "google": 1}


def test_projects_are_rated_by_the_analysis_and_keep_the_effect_seen_after_use(client):
    login(client)
    created = client.post("/api/projects", json={"name": "평가 대상"}, headers=ORIGIN).json()
    assert created["assessment"] is None and created["effect_before"] == ""
    analysis = """## 업무 요약
내용

## 과제 평가

| 항목 | 값 | 근거 |
|---|---|---|
| 효과 크기 | 4 | 월 20시간 절감 예상 |
| **반복·실수** | 5 / 5 | 매일 반복, 누락 잦음 |
| 연쇄 효과 | 확인 필요 | 대기 구간 미확인 |
| 사람 의존 해소 | 5 | 담당자 한 명만 방법을 안다 |
| 본업 집중 | 3 | |
| 영향 범위 | 2 | 한 팀 |
| 결과물의 질 | 확인 필요 | |
| 일이 늘어도 버티는가 | 4 | 건수가 늘면 사람이 더 필요 |
| 과제 구분 | 빠른 과제 | 범위가 분명 |
| 요청 유형 | 문서·보고서 작성, 반복 입력·복사, 기타 | |
"""
    why = {"impact": "월 20시간 절감 예상", "repetition": "매일 반복, 누락 잦음", "chain": "대기 구간 미확인", "kind": "범위가 분명",
           "dependence": "담당자 한 명만 방법을 안다", "reach": "한 팀", "scale": "건수가 늘면 사람이 더 필요"}
    # The six ratings about the way of working are read too; a row that is missing or says "확인 필요" counts as 0.
    work = {"dependence": 5, "focus": 3, "reach": 2, "quality": 0, "visibility": 0, "scale": 4}
    assert module.extract_project_assessment(analysis) == {
        "impact": 4, "repetition": 5, "chain": 0, **work, "kind": "quick", "themes": ["문서·보고서 작성", "반복 입력·복사"], "reasons": why}
    assert module.extract_project_assessment("## 업무 요약\n표 없음") is None
    with Session(module.engine) as db:
        module.save_project_assessment(db, created["id"], analysis)
        # A later result without the table keeps the rating that was read before.
        module.save_project_assessment(db, created["id"], "표 없는 결과")
        db.commit()
    listed = client.get("/api/projects").json()[0]
    assert listed["assessment"] == {"impact": 4, "repetition": 5, "chain": 0, **work, "kind": "quick",
                                    "themes": ["문서·보고서 작성", "반복 입력·복사"], "reasons": why}
    assert listed["team"] == ""  # the name "평가 대상" names no team
    # A rating that was read before reasons were kept gets them back from the analysis still stored.
    with Session(module.engine) as db:
        db.delete(db.get(module.ProjectAssessmentReasons, created["id"]))
        db.add(module.InterviewRoundResult(project_id=created["id"], number=1, stage="1", output=analysis))
        db.commit()
        assert module.restore_assessment_reasons(db) == 1 and module.restore_assessment_reasons(db) == 0
        db.commit()
    assert client.get("/api/projects").json()[0]["assessment"]["reasons"] == why
    teamed = client.post("/api/projects", json={"name": "운영관리팀 · 11/5 · 사옥 관리"}, headers=ORIGIN).json()
    assert teamed["team"] == "운영관리팀"
    assert client.delete("/api/projects/" + teamed["id"], headers=ORIGIN).status_code in (200, 204)
    # The effect is saved with the project and survives an edit that does not mention it.
    edited = client.put("/api/projects/" + created["id"], headers=ORIGIN,
                        json={"name": "평가 대상", "effect_before": "건당 1시간", "effect_after": "건당 10분", "effect_note": "11월 적용"}).json()
    assert (edited["effect_before"], edited["effect_after"], edited["effect_note"]) == ("건당 1시간", "건당 10분", "11월 적용")
    kept = client.put("/api/projects/" + created["id"], json={"name": "평가 대상 2"}, headers=ORIGIN).json()
    assert kept["name"] == "평가 대상 2" and kept["effect_after"] == "건당 10분" and kept["assessment"]["kind"] == "quick"
    # The analysis and the plan are told to write what the dashboard and the reader need.
    assert "## 과제 평가" in module.AGENT_GUIDES["1"] and "수동 또는 자동" in module.AGENT_GUIDES["3"]
    assert all(label in module.AGENT_GUIDES["1"] for label in ("사람 의존 해소", "본업 집중", "영향 범위", "결과물의 질", "현황 파악", "일이 늘어도 버티는가"))
    assert "과제 평가" not in module.BASE_AGENT_GUIDES["1"]
    assert client.delete("/api/projects/" + created["id"], headers=ORIGIN).status_code in (200, 204)
    with Session(module.engine) as db:
        assert db.get(module.ProjectAssessment, created["id"]) is None and db.get(module.ProjectEffect, created["id"]) is None
        assert db.get(module.ProjectAssessmentReasons, created["id"]) is None
        assert db.get(module.ProjectAssessmentScores, created["id"]) is None


def test_the_plan_sets_the_indicators_and_the_value_seen_after_use_is_kept(client):
    login(client)
    project = client.post("/api/projects", json={"name": "지표 대상"}, headers=ORIGIN).json()
    path = "/api/projects/" + project["id"]
    assert project["indicators"] == []
    # The plan and its review are told to carry the two tables.
    assert "## 자료와 권한" in module.AGENT_GUIDES["3"] and "## 효과 지표" in module.AGENT_GUIDES["3"]
    assert "자료와 권한" in module.AGENT_GUIDES["r"] and "효과 지표" in module.AGENT_GUIDES["r"]
    plan = """# 기획서

## 자료와 권한

| 자료 | 민감한 정도 | 볼 수 있는 사람 | 보관·반출 조건 | 근거 |
|---|---|---|---|---|
| IT 관리대장 | 제한 | 운영관리팀 | 반출 금지 | 설문 |

## 효과 지표

| 지표 | 지금 값 | 목표 값 | 재는 방법 | 재는 시점 |
|---|---|---|---|---|
| **건당 처리 시간** | 1시간 | 10분 | 대장 기록 시각 | 도입 4주 뒤 |
| 월 재작업 건수 | 확인 필요 | 절반 | 담당자 집계 | 도입 4주 뒤 |

## 다음 절
"""
    assert module.extract_plan_indicators("표가 없는 기획서") == []
    with Session(module.engine) as db:
        module.save_plan_indicators(db, project["id"], plan)
        db.commit()
    read = client.get(path).json()["indicators"]
    assert [(item["name"], item["before"], item["target"], item["after"]) for item in read] == [
        ("건당 처리 시간", "1시간", "10분", ""), ("월 재작업 건수", "확인 필요", "절반", "")]
    assert read[0]["method"] == "대장 기록 시각" and read[0]["when"] == "도입 4주 뒤"
    # A person enters what was seen after use, and adds an indicator of their own.
    read[0]["after"] = "12분"
    edited = client.put(path, headers=ORIGIN, json={"name": "지표 대상", "indicators": read + [{"name": "사용 인원", "after": "3명"}]}).json()
    assert [item["after"] for item in edited["indicators"]] == ["12분", "", "3명"]
    # An edit that does not mention the indicators leaves them, and a new plan keeps the entered values.
    assert client.put(path, headers=ORIGIN, json={"name": "지표 대상 2"}).json()["indicators"] == edited["indicators"]
    with Session(module.engine) as db:
        module.save_plan_indicators(db, project["id"], plan.replace("| 월 재작업 건수 | 확인 필요 | 절반 | 담당자 집계 | 도입 4주 뒤 |\n", "").replace("10분", "5분"))
        db.commit()
    again = client.get(path).json()["indicators"]
    assert [(item["name"], item["target"], item["after"]) for item in again] == [("건당 처리 시간", "5분", "12분"), ("사용 인원", "", "3명")]
    # An effect written the old way shows as one indicator.
    old = client.post("/api/projects", json={"name": "예전 방식"}, headers=ORIGIN).json()
    shown = client.put("/api/projects/" + old["id"], headers=ORIGIN, json={"name": "예전 방식", "effect_before": "건당 1시간", "effect_after": "건당 10분"}).json()
    assert [(item["name"], item["before"], item["after"]) for item in shown["indicators"]] == [("적용 효과", "건당 1시간", "건당 10분")]
    assert client.delete(path, headers=ORIGIN).status_code in (200, 204)


def test_a_project_in_use_collects_what_people_found_and_is_closed_by_a_person(client):
    login(client)
    project = client.post("/api/projects", json={"name": "운영관리팀 · 11/5 · 사옥 관리"}, headers=ORIGIN).json()
    path = "/api/projects/" + project["id"]
    canvas = client.get(path + "/workflow").json()
    # The node is on a canvas only when asked for, comes last, and adding it clears nothing already made.
    with Session(module.engine) as db:
        module.agent_state(db, project["id"], "4").output = "먼저 뽑은 작업"
        db.commit()
    linked = {**canvas, "links": canvas["links"] + [{"source": "4", "target": "rollout"}]}
    assert client.put(path + "/workflow", json=linked, headers=ORIGIN).status_code == 422
    assert client.get(path + "/rollout").json()["enabled"] is False
    saved = client.put(path + "/workflow", json={**linked, "rollout_node": True}, headers=ORIGIN)
    assert saved.status_code == 200 and saved.json()["rollout_node"] is True
    assert client.get(path + "/agents").json()["4"]["output"] == "먼저 뽑은 작업"
    onward = {**linked, "rollout_node": True, "links": linked["links"] + [{"source": "rollout", "target": "p"}]}
    assert client.put(path + "/workflow", json=onward, headers=ORIGIN).status_code == 422
    empty = client.get(path + "/rollout").json()
    assert empty == {"enabled": True, "started": "", "users": "", "token": "", "feedback": [], "closure": None, "history": [], "indicators": []}
    # It cannot be called solved before it is in use.
    assert client.post(path + "/rollout/close", json={"choice": "solved"}, headers=ORIGIN).status_code == 409
    assert client.put(path + "/rollout", json={"started": "11월"}, headers=ORIGIN).status_code == 422
    started = client.put(path + "/rollout", json={"started": "2026-11-20", "users": "운영관리팀 3명"}, headers=ORIGIN).json()
    assert (started["started"], started["users"]) == ("2026-11-20", "운영관리팀 3명")
    # One link per project. Whoever has it sees the project's name only and can write what they found.
    token = client.post(path + "/rollout/link", headers=ORIGIN).json()["token"]
    assert client.post(path + "/rollout/link", headers=ORIGIN).json()["token"] == token and len(token) > 30
    client.cookies.clear()
    page = client.get("/api/rollout-feedback/" + token).json()
    assert page["project"] == "운영관리팀 · 11/5 · 사옥 관리" and page["started"] == "2026-11-20" and page["closed"] is False
    assert set(page) == {"project", "started", "kinds", "closed"}
    assert client.get("/api/rollout-feedback/없는링크").status_code == 404
    assert client.post("/api/rollout-feedback/" + token, json={"kind": "error", "body": "저장 버튼이 두 번 눌립니다"}).status_code == 403
    assert client.post("/api/rollout-feedback/" + token, json={"kind": "error", "body": ""}, headers=ORIGIN).status_code == 422
    assert client.post("/api/rollout-feedback/" + token, headers=ORIGIN,
                       json={"author": "김담당", "kind": "error", "body": "저장 버튼이 두 번 눌립니다"}).status_code == 201
    assert client.get(path + "/rollout").status_code == 401
    login(client)
    client.post(path + "/rollout/feedback", json={"kind": "request", "body": "엑셀로 내려받고 싶습니다"}, headers=ORIGIN)
    view = client.get(path + "/rollout").json()
    assert [(item["author"], item["kind"], item["body"], item["fix"]) for item in view["feedback"]] == [
        ("", "request", "엑셀로 내려받고 싶습니다", ""), ("김담당", "error", "저장 버튼이 두 번 눌립니다", "")]
    # What was changed is written against the finding it answers.
    first = view["feedback"][1]["id"]
    fixed = client.put(f"{path}/rollout/feedback/{first}", json={"fix": "버튼을 한 번만 눌리게 고침"}, headers=ORIGIN).json()
    assert fixed["feedback"][1]["fix"] == "버튼을 한 번만 눌리게 고침" and fixed["feedback"][1]["fixed_at"] > 0
    assert client.put(f"{path}/rollout/feedback/999999", json={"fix": "x"}, headers=ORIGIN).status_code == 404
    # The plan's indicators sit beside the closing, with whether each was met as a person judged it.
    edited = client.put(path, headers=ORIGIN, json={"name": project["name"], "indicators": [
        {"name": "건당 처리 시간", "before": "1시간", "target": "10분", "after": "12분", "met": True}]}).json()
    assert edited["indicators"][0]["met"] is True and client.get(path + "/rollout").json()["indicators"][0]["after"] == "12분"
    marked = client.put(path + "/rollout/indicators", headers=ORIGIN, json=[
        {"name": "건당 처리 시간", "before": "1시간", "target": "10분", "after": "9분", "met": True}]).json()
    assert marked["indicators"][0]["after"] == "9분" and client.get(path).json()["indicators"][0]["met"] is True
    # Closing is a person's call and stays on the record. Anything but "해결됨" needs a reason.
    assert client.post(path + "/rollout/close", json={"choice": "more"}, headers=ORIGIN).status_code == 422
    more = client.post(path + "/rollout/close", json={"choice": "more", "reason": "엑셀 내려받기 뒤에 다시"}, headers=ORIGIN).json()
    assert more["closure"]["choice"] == "more" and client.get(path).json()["stage"] != "completed"
    solved = client.post(path + "/rollout/close", json={"choice": "solved"}, headers=ORIGIN).json()
    assert solved["closure"]["choice"] == "solved" and [entry["choice"] for entry in solved["history"]] == ["solved", "more"]
    assert client.get(path).json()["stage"] == "completed"
    assert client.get("/api/rollout-feedback/" + token).json()["closed"] is True
    reopened = client.delete(path + "/rollout/close", headers=ORIGIN).json()
    assert reopened["closure"] is None and [entry["choice"] for entry in reopened["history"]] == ["", "solved", "more"]
    assert client.get(path).json()["stage"] == "development"
    assert client.delete(path + "/rollout/close", headers=ORIGIN).status_code == 409
    assert client.delete(path, headers=ORIGIN).status_code in (200, 204)
    with Session(module.engine) as db:
        for model in (module.ProjectRollout, module.RolloutFeedback, module.ProjectClosure):
            assert db.scalar(module.select(module.func.count()).select_from(model).where(model.project_id == project["id"])) == 0


def test_the_selection_node_holds_the_work_until_a_person_decides(client):
    login(client)
    project = client.post("/api/projects", json={"name": "운영관리팀 · 11/5 · 사옥 관리"}, headers=ORIGIN).json()
    path = "/api/projects/" + project["id"]
    canvas = client.get(path + "/workflow").json()
    # A new project starts with the node right after the analysis. Without it, a canvas cannot connect to it.
    assert canvas["selection_node"] is True and {("1", "select"), ("select", "2")} <= {(link["source"], link["target"]) for link in canvas["links"]}
    assert not any(link["source"] == "1" and link["target"] != "select" for link in canvas["links"])
    assert client.put(path + "/workflow", json={**canvas, "selection_node": False}, headers=ORIGIN).status_code == 422
    # Taking the node out and putting it back joins the same steps, so results already made are kept.
    with Session(module.engine) as db:
        module.agent_state(db, project["id"], "2").output = "먼저 만든 비교"
        db.commit()
    plain = {**canvas, "selection_node": False, "positions": {},
             "links": [link for link in canvas["links"] if "select" not in (link["source"], link["target"])]
             + [{"source": "1", "target": link["target"]} for link in canvas["links"] if link["source"] == "select"]}
    assert client.put(path + "/workflow", json=plain, headers=ORIGIN).status_code == 200
    assert client.put(path + "/workflow", json=canvas, headers=ORIGIN).status_code == 200
    assert client.get(path + "/agents").json()["2"]["output"] == "먼저 만든 비교"
    # A real change of input still clears what was made from the old input.
    rewired = {**canvas, "links": [link for link in canvas["links"] if (link["source"], link["target"]) != ("select", "2")]}
    assert client.put(path + "/workflow", json=rewired, headers=ORIGIN).status_code == 200
    assert client.get(path + "/agents").json()["2"]["output"] == ""
    assert client.put(path + "/workflow", json=canvas, headers=ORIGIN).status_code == 200
    # Nothing can be decided before the analysis has rated the work.
    assert client.get(path + "/selection").json() == {"enabled": True, "ready": False, "current": None, "history": [], "excerpt": [], "rules": [], "assessment": None}
    assert client.post(path + "/selection", json={"choice": "go"}, headers=ORIGIN).status_code == 409
    analysis = "## 업무 요약\n\n담당자가 대장을 손으로 갱신한다. 고객사 정보가 일부 들어 있다.\n\n## 과제 평가\n\n| 항목 | 값 | 근거 |\n|---|---|---|\n| 효과 크기 | 4 | 월 20시간 |\n| 반복·실수 | 5 | 매일 |\n| 과제 구분 | 빠른 과제 | |\n| 요청 유형 | 문서·보고서 작성 | |\n"
    with Session(module.engine) as db:
        state = module.agent_state(db, project["id"], "1")
        state.output = analysis
        module.save_project_assessment(db, project["id"], analysis)
        db.commit()
    listed = next(item for item in client.get("/api/projects").json() if item["id"] == project["id"])
    assert listed["selection"] == "" and listed["selection_waiting"] is True
    view = client.get(path + "/selection").json()
    assert view["assessment"]["impact"] == 4 and view["assessment"]["themes"] == ["문서·보고서 작성"]
    assert view["ready"] and view["excerpt"] == ["담당자가 대장을 손으로 갱신한다. 고객사 정보가 일부 들어 있다."]
    # Without a judgment there is no place to give; what the analysis names is still noticed.
    assert [rule["tag"] for rule in view["rules"]] == ["자료 주의"]
    # Plain rules: the place among projects judged at the same point, too many unknowns, and customer data named in the analysis.
    # The latest judgment counts: 2차 (after the interview) over 1차 (after the survey).
    with Session(module.engine) as db:
        db.add(module.SurveyRating(project_id=project["id"], digest="t", rating=json.dumps({"size": 5, "timing": 5, "shared": 5})))
        db.commit()
    first = client.get(path + "/selection").json()["rules"]
    assert [rule["tag"] for rule in first] == ["순위", "자료 주의"] and "1차 판단(설문 뒤)을 받은 과제" in first[0]["text"]
    with Session(module.engine) as db:
        db.add(module.InterviewRating(project_id=project["id"], digest="t", rating=json.dumps({"size": 4, "timing": 0, "feasible": 0, "shared": 0})))
        db.commit()
    view = client.get(path + "/selection").json()
    assert [rule["tag"] for rule in view["rules"]] == ["순위", "근거 부족", "자료 주의"]
    assert "2차 판단(인터뷰 뒤)을 받은 과제" in view["rules"][0]["text"] and "1위" in view["rules"][0]["text"]
    assert "네 가지 기준 중 3가지" in view["rules"][1]["text"]

    def next_stage_inputs():
        with Session(module.engine) as db:
            return module.connected_agent_inputs(db, project["id"], "2", module.workflow_definition(db, project["id"]))

    # Until someone says "진행", the node passes nothing on.
    with pytest.raises(module.HTTPException) as blocked:
        next_stage_inputs()
    assert blocked.value.status_code == 409 and "과제 선정" in blocked.value.detail
    assert client.post(path + "/selection", json={"choice": "hold"}, headers=ORIGIN).status_code == 422  # a reason is needed
    assert client.post(path + "/selection", json={"choice": "go"}).status_code == 403
    held = client.post(path + "/selection", json={"choice": "hold", "reason": "대기 구간 확인 뒤 다시"}, headers=ORIGIN).json()
    assert held["current"]["choice"] == "hold" and held["current"]["score"] == 9 and held["current"]["unknowns"] == 7
    with pytest.raises(module.HTTPException):
        next_stage_inputs()
    gone = client.post(path + "/selection", json={"choice": "go"}, headers=ORIGIN).json()
    assert gone["current"]["choice"] == "go" and [entry["choice"] for entry in gone["history"]] == ["go", "hold"]
    assert next_stage_inputs() == [{"agent": "1", "output": analysis}]
    listed = next(item for item in client.get("/api/projects").json() if item["id"] == project["id"])
    assert listed["selection"] == "go" and listed["selection_waiting"] is False
    # Taking it back closes the node again and stays on the record.
    undone = client.delete(path + "/selection", headers=ORIGIN).json()
    assert undone["current"] is None and [entry["choice"] for entry in undone["history"]] == ["", "go", "hold"]
    assert client.delete(path + "/selection", headers=ORIGIN).status_code == 409
    with pytest.raises(module.HTTPException):
        next_stage_inputs()
    # A new analysis asks for the decision again.
    client.post(path + "/selection", json={"choice": "go"}, headers=ORIGIN)
    with Session(module.engine) as db:
        definition = module.workflow_definition(db, project["id"])
        module.invalidate_results(db, project["id"], module.downstream_nodes(module.workflow_links(definition), {"1"}))
        db.commit()
    again = client.get(path + "/selection").json()
    assert again["current"] is None and again["history"][0]["by"] == "시스템"
    # A second project asking for the same kind of thing shows up in the rules, with what was decided before.
    other = client.post("/api/projects", json={"name": "통합기술본부 · 11/14 · 보고서"}, headers=ORIGIN).json()
    with Session(module.engine) as db:
        module.agent_state(db, other["id"], "1").output = analysis
        module.save_project_assessment(db, other["id"], analysis)
        db.commit()
    client.post(path + "/selection", json={"choice": "go"}, headers=ORIGIN)
    shared = next(rule for rule in client.get("/api/projects/" + other["id"] + "/selection").json()["rules"] if rule["tag"] == "공통 요청")
    assert "1개" in shared["text"] and "진행 1건" in shared["text"]
    assert client.delete(path, headers=ORIGIN).status_code in (200, 204)
    with Session(module.engine) as db:
        assert db.scalar(module.select(module.func.count()).select_from(module.TaskDecision).where(module.TaskDecision.project_id == project["id"])) == 0


def test_survey_wording_is_edited_from_the_home_screen(client):
    form = client.get("/api/survey-form").json()
    by_id = {question["id"]: question for section in form["sections"] for question in section["questions"]}
    form["title"] = "  새 설문 제목 "
    form["intro"] = ["첫 안내", " "]
    form["sections"][1]["title"] = "개선할 업무"
    by_id["Q02"].update(title="소속 팀을 적어 주세요.", help="예시 · 운영관리팀", required=False)
    by_id["Q10"]["options"] = by_id["Q10"]["options"][:2] + ["분기에 한 번"]
    by_id["Q12"].update(options=by_id["Q12"]["options"][:2], max=5)
    old_branch = by_id["Q13"]["options"][1]
    by_id["Q13"]["options"][1] = "새 프로그램이 필요해요."
    by_id["Q01"].update(type="long")  # the kind of an existing question cannot be changed from the screen
    assert client.put("/api/survey-form", json=form, headers=ORIGIN).status_code == 401
    login(client)
    assert client.put("/api/survey-form", json=form).status_code == 403
    for broken in ({**form, "title": " "}, ):
        assert client.put("/api/survey-form", json=broken, headers=ORIGIN).status_code == 422
    saved = client.put("/api/survey-form", json=form, headers=ORIGIN)
    assert saved.status_code == 200
    again = client.get("/api/survey-form").json()
    assert again == saved.json() and again["title"] == "새 설문 제목" and again["intro"] == ["첫 안내"]
    kept = {question["id"]: question for section in again["sections"] for question in section["questions"]}
    assert len(kept) == 40 and kept["Q01"]["type"] == "single"
    assert again["sections"][1]["title"] == "개선할 업무"
    assert kept["Q02"]["title"] == "소속 팀을 적어 주세요." and kept["Q02"]["required"] is False
    assert kept["Q10"]["options"][-1] == "분기에 한 번" and len(kept["Q10"]["options"]) == 3
    assert kept["Q12"]["max"] == 2  # never more than there are choices
    # The page that followed the renamed choice still follows it.
    assert [section["show_if"]["equals"] for section in again["sections"] if section["id"] == "new"] == ["새 프로그램이 필요해요."]
    assert old_branch not in kept["Q13"]["options"]
    # A question whose answer picks the next page keeps its number of choices; the same choice twice is refused.
    by_id["Q13"]["options"] = kept["Q13"]["options"][:3]
    assert client.put("/api/survey-form", json=form, headers=ORIGIN).status_code == 422
    by_id["Q13"]["options"] = kept["Q13"]["options"]
    by_id["Q10"]["options"] = ["같은 답", "같은 답"]
    assert client.put("/api/survey-form", json=form, headers=ORIGIN).status_code == 422
    assert client.get("/api/survey-form").json() == again
    # The survey page accepts the new wording and no longer needs the answer that became optional.
    answers = {question["id"]: (question["options"][:1] if question["type"] == "multi" else question["options"][0] if question["type"] == "single" else "답")
               for question in kept.values()}
    answers.update(Q13="새 프로그램이 필요해요.", Q02="")
    assert client.post("/api/survey-form/responses", json={"answers": answers}, headers=ORIGIN).status_code == 201
    with Session(module.engine) as db:
        stored = json.loads(db.scalar(module.select(module.SurveyResponse.answers)))
    assert "B01" in stored and "Q02" not in stored
    # A question is added under a sub-number of the one above it, and one that nothing depends on can be removed.
    form = client.get("/api/survey-form").json()
    assert form["locked"].keys() == {"Q02", "Q08", "Q13", "Q20"}
    first = form["sections"][0]["questions"]
    first.insert(4, {"id": "Q05-1", "type": "single", "title": "새로 묻는 것", "help": "", "required": True, "options": ["예", "아니오"], "other": True})
    form["sections"][0]["questions"] = [question for question in first if question["id"] != "Q06-2"]
    changed = client.put("/api/survey-form", json=form, headers=ORIGIN)
    assert changed.status_code == 200
    now = changed.json()
    numbers = [question["id"] for question in now["sections"][0]["questions"]]
    assert numbers[3:6] == ["Q05", "Q05-1", "Q06"] and "Q06-2" not in numbers and now["retired"] == ["Q06-2"]
    added = now["sections"][0]["questions"][4]
    assert added == {"id": "Q05-1", "title": "새로 묻는 것", "type": "single", "help": "", "required": True, "options": ["예", "아니오"], "other": True}
    # The survey page asks the new question from then on.
    assert client.post("/api/survey-form/responses", json={"answers": answers}, headers=ORIGIN).status_code == 422
    assert client.post("/api/survey-form/responses", json={"answers": {**answers, "Q05-1": "예"}}, headers=ORIGIN).status_code == 201
    # A removed number is not handed out again; a made-up number, a question the program reads and an empty page are refused.
    def refused(edit):
        trial = json.loads(json.dumps(now))
        edit(trial["sections"])
        return client.put("/api/survey-form", json=trial, headers=ORIGIN).status_code == 422
    fresh = {"type": "text", "title": "또 하나", "help": "", "required": False}
    assert refused(lambda sections: sections[0]["questions"].append({**fresh, "id": "Q06-2"}))
    assert refused(lambda sections: sections[0]["questions"].append({**fresh, "id": "Q99"}))
    assert refused(lambda sections: sections[0]["questions"].append({**fresh, "id": "Q07-1", "type": "table"}))
    assert refused(lambda sections: sections[0]["questions"].append({**fresh, "id": "Q07-1", "title": ""}))
    assert refused(lambda sections: sections[0]["questions"].pop(1))  # Q02 names the team
    assert refused(lambda sections: sections[2].update(questions=[]))
    assert refused(lambda sections: sections[0]["questions"].append(dict(sections[0]["questions"][0])))
    assert client.get("/api/survey-form").json() == now


def test_mail_goes_straight_to_a_server_that_needs_no_account(monkeypatch):
    steps = []

    class Server:
        def __init__(self, host, port, timeout):
            steps.append(("connect", host, port))
        def ehlo(self):
            steps.append("ehlo")
        def has_extn(self, name):
            return name == "starttls"
        def starttls(self, context):
            # The first try checks the certificate and fails on an old one; the second goes ahead without the check.
            steps.append("starttls")
            if steps.count("starttls") == 1:
                raise module.ssl.SSLError("certificate verify failed")
        def close(self):
            steps.append("close")

    monkeypatch.setattr(module.smtplib, "SMTP", Server)
    monkeypatch.setattr(module.smtplib, "SMTP_SSL", lambda host, port, timeout: steps.append(("ssl", host, port)))
    module.open_mail_server("mail.example.test", 25)
    assert steps == [("connect", "mail.example.test", 25), "ehlo", "starttls", "close",
                     ("connect", "mail.example.test", 25), "ehlo", "starttls", "ehlo"]
    steps.clear()
    module.open_mail_server("smtp.example.test", 465)
    assert steps == [("ssl", "smtp.example.test", 465)]


def test_responses_are_chosen_from_the_programs_store_and_google_can_be_switched_off(client, monkeypatch):
    login(client)
    project_id = client.post("/api/projects", json={"name": "이관", "description": "설명"}, headers=ORIGIN).json()["id"]
    path = f"/api/projects/{project_id}/google-survey"
    # With nothing stored and no Google connection there is nothing to choose from.
    assert client.get(path + "/preview").status_code == 409
    with Session(module.engine) as db:
        db.add(module.SurveyResponse(id="r-1", submitted=1794000000.0, source="google", answers=json.dumps({"Q02": "운영관리팀", "Q08": "공과금 취합"})))
        db.add(module.SurveyResponse(id="r-2", submitted=1794000600.0, source="form", answers=json.dumps({"Q02": "UX그룹", "Q12": ["반복 입력", "기타 내용"]})))
        db.commit()
    preview = client.get(path + "/preview").json()
    assert preview["total"] == 2 and preview["headers"][0] == "타임스탬프" and len(preview["ids"]) == 2
    newest = dict(zip(preview["headers"], preview["rows"][0]))  # newest first
    assert newest["Q02. 어느 부서 또는 팀에 소속되어 있나요?"] == "UX그룹"
    assert newest["Q11. 그 업무에서 특히 불편한 점은 무엇인가요?"] == "반복 입력, 기타 내용"
    # Switching Google off leaves the same list and tells the screen there is nothing to connect.
    monkeypatch.setenv("AX_GOOGLE_SURVEY", "false")
    assert client.get(path + "/preview").json()["ids"] == preview["ids"]
    status = client.get(path).json()
    assert status["connected"] is True and status["google"] is False and status["needs_reconnect"] is False
    monkeypatch.setenv("AX_SURVEY_AUTO", "true")
    with Session(module.engine) as db:
        db.add(module.Organization(id=module.LOCAL_ORG_ID, name="로컬"))
        db.commit()
        module.ensure_survey_intake(db)
        # The record keeper exists for the program's survey page; nothing of Google's is set up.
        assert db.get(module.Project, module.SURVEY_INTAKE_PROJECT) is not None
        assert db.get(module.GoogleSurveyLink, module.SURVEY_INTAKE_PROJECT) is None


def test_calendar_plans_can_be_added_edited_and_removed_and_gathered_items_hidden(client):
    login(client)
    project_id = client.post("/api/projects", json={"name": "운영관리팀 · 11/10 · 정산 업무"}, headers=ORIGIN).json()["id"]
    plan = {"project_id": project_id, "day": "2026-11-20", "time": "14:00", "kind": "meeting", "label": "정산 담당자 회의", "note": "엑셀 양식 받기", "room": "S1 회의실 (8명)"}
    made = client.post("/api/calendar/items", json=plan, headers=ORIGIN)
    assert made.status_code == 201
    item = made.json()
    assert (item["own"], item["team"], item["kind"], item["time"], item["room"]) == (True, "운영관리팀", "meeting", "14:00", "S1 회의실 (8명)")
    events = client.get("/api/calendar?month=2026-11").json()["events"]
    assert [event["label"] for event in events if event.get("own")] == ["정산 담당자 회의"]
    # editing moves it to another day; a wrong time or kind is refused
    moved = client.put(f"/api/calendar/items/{item['id']}", json={**plan, "day": "2026-12-02", "time": ""}, headers=ORIGIN).json()
    moved = client.put(f"/api/calendar/items/{item['id']}", json={**plan, "day": "2026-12-02", "time": "", "room": ""}, headers=ORIGIN).json()
    assert (moved["day"], moved["time"], moved["room"]) == ("2026-12-02", "", "")
    assert not [event for event in client.get("/api/calendar?month=2026-11").json()["events"] if event.get("own")]
    assert client.post("/api/calendar/items", json={**plan, "time": "25:00"}, headers=ORIGIN).status_code == 422
    assert client.post("/api/calendar/items", json={**plan, "kind": "party"}, headers=ORIGIN).status_code == 422
    # another workspace cannot see, change or remove it
    login(client, "b")
    assert client.get("/api/calendar?month=2026-12").json()["events"] == []
    assert client.delete(f"/api/calendar/items/{item['id']}", headers=ORIGIN).status_code == 404
    assert client.post("/api/calendar/items", json=plan, headers=ORIGIN).status_code == 404
    login(client)
    # one plan can be for several projects: it sits under the first and names the rest
    other = client.post("/api/projects", json={"name": "품질기술팀 · 11/12 · 긴급 지원"}, headers=ORIGIN).json()["id"]
    both = client.put(f"/api/calendar/items/{item['id']}", json={**plan, "project_ids": [project_id, other, project_id]}, headers=ORIGIN).json()
    assert (both["project_id"], both["project_ids"], both["projects"][1]) == (project_id, [project_id, other], "품질기술팀 · 11/12 · 긴급 지원")
    assert client.get("/api/calendar?month=2026-11").json()["events"][0]["project_ids"] == [project_id, other]
    assert client.post("/api/calendar/items", json={**plan, "project_id": "", "project_ids": []}, headers=ORIGIN).status_code == 422
    assert client.post("/api/calendar/items", json={**plan, "project_ids": [project_id, "missing"]}, headers=ORIGIN).status_code == 404
    client.put(f"/api/calendar/items/{item['id']}", json={**plan, "day": "2026-12-02"}, headers=ORIGIN)
    assert client.delete(f"/api/calendar/items/{item['id']}", headers=ORIGIN).status_code == 204
    assert client.get("/api/calendar?month=2026-12").json()["events"] == []
    # a gathered item can be hidden and shown again; it stays in the project's own record
    with Session(module.engine) as db:
        db.add(module.ProjectEvent(project_id=project_id, kind="run", label="인터뷰 분석 실행", at=module.datetime(2026, 11, 12, 9).timestamp()))
        db.commit()
    gathered = client.get("/api/calendar?month=2026-11").json()
    run = next(event for event in gathered["events"] if event["kind"] == "run")
    assert client.post("/api/calendar/hidden", json={"key": run["key"]}, headers=ORIGIN).status_code == 204
    after = client.get("/api/calendar?month=2026-11").json()
    assert not [event for event in after["events"] if event["kind"] == "run"] and [event["key"] for event in after["hidden"]] == [run["key"]]
    assert [event["kind"] for event in client.get(f"/api/projects/{project_id}/activity").json()] == ["run"]
    assert client.delete(f"/api/calendar/hidden/{run['key']}", headers=ORIGIN).status_code == 204
    assert [event["kind"] for event in client.get("/api/calendar?month=2026-11").json()["events"]] == ["run"]


def test_a_renamed_project_counts_as_the_team_in_its_name(client):
    assert module.project_team("운영관리팀 · 11/11 · 비용 관리", "AI엔지니어링그룹") == "운영관리팀"
    assert module.project_team("비용 관리", "AI엔지니어링그룹") == "AI엔지니어링그룹"
    assert module.project_team("비용 관리") == "비용 관리"
    login(client)
    project_id = client.post("/api/projects", json={"name": "운영관리팀 · 11/11 · 비용 관리"}, headers=ORIGIN).json()["id"]
    with Session(module.engine) as db:
        db.add(module.SurveyDelivery(project_id=project_id, id="d1", email="", clickup_list="", created=0,
                                     response="타임스탬프: 2026. 11. 11 오전 9:00:00\nQ02. 어느 부서 또는 팀에 소속되어 있나요?: AI엔지니어링그룹"))
        db.commit()
    survey = [event for event in client.get("/api/calendar?month=2026-11").json()["events"] if event["kind"] == "survey"]
    assert [event["team"] for event in survey] == ["운영관리팀"]
    # the status board reads the team from the survey summaries
    with Session(module.engine) as db:
        db.add(module.Attachment(id="rn1", project_id=project_id, kind="survey", filename="a.txt", size=1,
                                 content="타임스탬프: 2026. 11. 11 오전 9:00:00\nQ02. 어느 부서 또는 팀에 소속되어 있나요?: AI엔지니어링그룹".encode()))
        db.commit()
    assert [item["team"] for item in client.get("/api/survey-summaries").json() if item["id"] == project_id] == ["운영관리팀"]


def test_sheet_checks_name_their_questions_and_notes_say_how_to_read_them():
    assert "- [ ] 확인할 내용 (Q3, Q5)" in module.SHEET_CHECK_GUIDE
    assert "현장 질문 · " in module.INTERVIEWER_NOTES_GUIDE and "확인 항목 · " in module.INTERVIEWER_NOTES_GUIDE
    # The result screen divides the analysis by these headings.
    assert "### F-01." in module.ANALYSIS_LAYOUT_GUIDE and "## 3. 근거가 있는 문제 목록" in module.ANALYSIS_LAYOUT_GUIDE


def test_noted_addresses_say_whether_a_node_can_look_at_them(client, monkeypatch):
    login(client)
    project = client.post("/api/projects", json={"name": "주소 확인"}, headers=ORIGIN).json()
    path = "/api/projects/" + project["id"]
    urls = [f"https://example.com/p{number}" for number in range(10)]
    client.post(path + "/memos", json={"body": "응답자가 본 화면 " + urls[0] + " 그리고 사내 http://10.10.49.252/x", "author": "가"}, headers=ORIGIN)
    client.post(path + "/memos", json={"body": "\n".join(urls[1:]), "author": "가"}, headers=ORIGIN)
    monkeypatch.setattr(module, "reference_link_state", lambda url: "internal" if "10.10." in url else "ok")
    monkeypatch.setattr(module, "capture_browser", lambda: "/usr/bin/chrome")
    view = client.get(path + "/reference-links").json()
    assert view["limit"] == 8 and view["ready"] and view["runs"] == {}
    assert [link["state"] for link in view["links"]] == ["ok", "internal"] + ["ok"] * 6 + ["over"] * 3
    # A run remembers what it saw: the picture it got, the office address, the page that failed, the ones past the ceiling.
    monkeypatch.setattr(module, "public_web_address", lambda url: "10.10." not in url)
    with module.Session(module.engine) as db:
        noted = module.reference_links(db, project["id"])
    module.keep_reference_run(project["id"], "2", noted, {urls[0]})
    run = client.get(path + "/reference-links").json()["runs"]["2"]
    assert [link["state"] for link in run["links"]] == ["seen", "internal"] + ["failed"] * 6 + ["over"] * 3


def test_system_map_joins_what_the_nodes_wrote(client):
    login(client)
    text = ("# 지도\n\n## 시스템\n\n| 이름 | 맡은 곳 | 지금 상태 | 하는 일 |\n|---|---|---|---|\n| X-EMS | DB기술본부 | 쓰는 중 | 일정 |\n"
            "| 업무관리시스템 (이름 확인 필요) | 통합기술2그룹 | 만드는 중 | 배정 |\n\n## 연결\n\n| 어디서 | 어디로 | 오가는 것 | 지금 | 이으면 |\n|---|---|---|---|---|\n"
            "| X-EMS | 업무관리시스템 (이름 확인 필요) | 엔지니어 일정 | 요청함 | 이중 입력이 없어짐 |\n")
    assert module.system_map_of("## 시스템\n\n글만 있고 표가 없음") is None
    assert module.system_map_of(text)["links"] == [{"from": "X-EMS", "to": "업무관리시스템 (이름 확인 필요)", "what": "엔지니어 일정",
                                                    "now": "요청함", "then": "이중 입력이 없어짐"}]
    project = client.post("/api/projects", json={"name": "통합기술2그룹 · 11/13 · 요건관리"}, headers=ORIGIN).json()
    other = client.post("/api/projects", json={"name": "결과 없는 과제"}, headers=ORIGIN).json()
    with Session(module.engine) as db:
        db.add(module.AgentState(project_id=project["id"], stage="c", instructions="", output=text))
        db.add(module.AgentState(project_id=other["id"], stage="1", instructions="", output="## 연결\n\n표 없음"))
        db.commit()
    found = client.get("/api/system-map").json()
    assert [(item["id"], item["team"], len(item["systems"]), len(item["links"])) for item in found] == [(project["id"], "통합기술2그룹", 2, 1)]


def test_meeting_notes_are_summarized_then_sent_to_one_clickup_page(client, monkeypatch):
    import io

    login(client)
    monkeypatch.setattr(module, "LOCAL", True)
    monkeypatch.setenv("AX_CODEX_ENABLED", "true")
    seen = []
    monkeypatch.setattr(module, "write_meeting_summary", lambda text, terms=(), facts="": seen.append((list(terms), facts)) or "## 한 줄 요약\n" + text[:6])
    monkeypatch.setattr(module, "start_meeting_summary", module.summarize_meeting)
    assert client.get("/api/meeting-notes").json() == {"notes": [], "can_summarize": True, "can_send": False, "place": ""}
    query = {"title": "주간 회의", "day": "2026-11-27", "filename": "회의.txt", "attendees": "김 이사님,  박 대리", "schedule": "오전 10:03 시작(83분)"}
    assert client.post("/api/meeting-notes", params=query | {"filename": "회의.pdf"}, content=b"x", headers=ORIGIN).status_code == 415
    assert client.post("/api/meeting-notes", params=query, content=b"", headers=ORIGIN).status_code == 422
    note = client.post("/api/meeting-notes", params=query, content="배포 일정을 정했다".encode("cp949"), headers=ORIGIN).json()
    saved = client.get("/api/meeting-notes/" + note["id"]).json()
    assert (saved["status"], saved["summary"], saved["source"]) == ("ready", "## 한 줄 요약\n배포 일정을", "배포 일정을 정했다")
    # Another organization sees nothing of it. (In local mode everyone is the one local account, so it is off here.)
    monkeypatch.setattr(module, "LOCAL", False)
    login(client, "b")
    assert client.get("/api/meeting-notes").json()["notes"] == []
    assert client.get("/api/meeting-notes/" + note["id"]).status_code == 404
    login(client)
    monkeypatch.setattr(module, "LOCAL", True)
    # Nowhere to send it until the server names the page.
    assert client.post(f"/api/meeting-notes/{note['id']}/send", headers=ORIGIN).status_code == 503
    monkeypatch.setenv("AX_CLICKUP_TOKEN", "test-token")
    monkeypatch.setenv("AX_CLICKUP_MEETING_PAGE", "https://app.clickup.com/123/v/dc/abc-1/abc-2")
    assert client.get("/api/meeting-notes").json()["can_send"] is True
    edited = client.put("/api/meeting-notes/" + note["id"], headers=ORIGIN,
                        json={"title": "주간 회의", "day": "2026-11-27", "summary": "## 한 줄 요약\n고친 요약"}).json()
    assert edited["summary"] == "## 한 줄 요약\n고친 요약"
    calls = []

    def open_request(request, timeout):
        calls.append((request.get_method(), request.full_url, json.loads(request.data) if request.data else None))
        return io.BytesIO(b'{"id":"abc-3"}')

    monkeypatch.setattr(module, "build_opener", lambda *args: SimpleNamespace(open=open_request))
    sent = client.post(f"/api/meeting-notes/{note['id']}/send", headers=ORIGIN).json()
    assert (sent["url"], sent["behind"]) == ("https://app.clickup.com/123/v/dc/abc-1/abc-3", False)
    assert calls == [("POST", "https://api.clickup.com/api/v3/workspaces/123/docs/abc-1/pages", {
        "name": "2026-11-27 주간 회의", "parent_page_id": "abc-2", "content": "회의 날짜: 2026-11-27\n\n## 한 줄 요약\n고친 요약", "content_format": "text/md"})]
    # Changed after sending: the page is behind, and sending again updates the same page.
    changed = client.put("/api/meeting-notes/" + note["id"], headers=ORIGIN,
                         json={"title": "주간 회의", "day": "2026-11-27", "summary": "회의 날짜: 2020-01-01\n\n다시 고침"}).json()
    assert changed["behind"] is True
    client.post(f"/api/meeting-notes/{note['id']}/send", headers=ORIGIN)
    assert calls[1] == ("PUT", "https://api.clickup.com/api/v3/workspaces/123/docs/abc-1/pages/abc-3", {
        "name": "2026-11-27 주간 회의", "content": "회의 날짜: 2026-11-27\n\n다시 고침", "content_format": "text/md", "content_edit_mode": "replace"})
    # The guide the summaries follow: the section names the team dashboard reads.
    assert all(name in module.MEETING_SUMMARY_PROMPT for name in ("## 회의 개요", "- 참석자:", "## 참고 사항", "## 결정 사항", "## 액션 아이템", "| 항목 | 담당 | 기한 |", "## 주요 논의 사항", "`미정`"))
    # The company's own tool takes the place of ClickUp once the server names a folder there: one document for a
    # meeting, and the same document again after a change.
    monkeypatch.setenv("AX_MEETING_FOLDER", "http://10.0.0.9:8080/ws-1/v/o/f/folder-1")
    assert client.get("/api/meeting-notes").json()["place"] == "ClickUp"
    monkeypatch.setenv("AX_MEETING_TOKEN", "test-token-2")
    assert client.get("/api/meeting-notes").json()["place"] == "EXION"
    del calls[:]
    moved = client.post(f"/api/meeting-notes/{note['id']}/send", headers=ORIGIN).json()
    assert moved["url"] == "http://10.0.0.9:8080/ws-1/v/dc/abc-3/abc-3"
    # The year's document is looked for (and made when missing), then a page named by the day is added to it.
    assert calls == [
        ("GET", "http://10.0.0.9:8080/api/v3/workspaces/ws-1/docs?parent_id=folder-1&parent_type=5", None),
        ("POST", "http://10.0.0.9:8080/api/v3/workspaces/ws-1/docs", {"name": "2026", "parent": {"id": "folder-1", "type": 5}, "create_page": False}),
        ("GET", "http://10.0.0.9:8080/api/v3/workspaces/ws-1/docs/abc-3/pages?max_page_depth=-1", None),
        ("POST", "http://10.0.0.9:8080/api/v3/workspaces/ws-1/docs/abc-3/pages", {"name": "261127", "content": "회의 날짜: 2026-11-27\n\n다시 고침", "content_format": "text/md"})]
    client.post(f"/api/meeting-notes/{note['id']}/send", headers=ORIGIN)
    assert calls[4] == ("PUT", "http://10.0.0.9:8080/api/v3/workspaces/ws-1/docs/abc-3/pages/abc-3", {
        "content": "회의 날짜: 2026-11-27\n\n다시 고침", "content_format": "text/md", "content_edit_mode": "replace"})
    assert module.set_meeting_day("## 회의 개요\n- 회의 날짜: 2020-01-01\n- 목적: 점검", "2026-11-25", add=True) == (
        "회의 날짜: 2026-11-25\n\n## 회의 개요\n- 회의 날짜: 2026-11-25\n- 목적: 점검")
    assert module.meeting_page_names([{"name": "261127", "pages": [{"name": "261127_2"}]}, {"name": ""}]) == {"261127", "261127_2"}
    # Words often written down wrong: kept once each, handed to the model, and put right even where it missed them.
    kept = client.put("/api/meeting-terms", headers=ORIGIN, json={"terms": [
        {"wrong": "배포 일정", "right": "출시 일정"}, {"wrong": "배포 일정", "right": "출시 날짜"}, {"wrong": "같은말", "right": "같은말"}]}).json()
    assert kept == {"terms": [{"wrong": "배포 일정", "right": "출시 날짜"}]} == client.get("/api/meeting-terms").json()
    assert client.put("/api/meeting-terms", headers=ORIGIN, json={"terms": [{"wrong": "가", "right": "나나"}]}).status_code == 422
    # Changed while correcting: the next summary is written with the new names, the time left as it was.
    client.put("/api/meeting-notes/" + note["id"], headers=ORIGIN,
               json={"title": "주간 회의", "day": "2026-11-27", "summary": "다시 고침", "attendees": "김 이사님, 박 대리, 이 사원"})
    again = client.post(f"/api/meeting-notes/{note['id']}/summary", headers=ORIGIN)
    assert again.status_code == 200 and seen[-1][0] == [("배포 일정", "출시 날짜")]
    # Who was there and when it ran, as the person said when putting it in, reach the model with the day.
    assert seen[-1][1] == "\n알려진 것:\n- 회의 날짜: 2026-11-27\n- 진행: 오전 10:03 시작(83분)\n- 참석자: 김 이사님, 박 대리, 이 사원\n"
    assert module.set_meeting_day("## 회의 개요\n- 회의 날짜: 2020-01-01\n- 목적: 점검", "2026-11-25") == "## 회의 개요\n- 회의 날짜: 2026-11-25\n- 목적: 점검"
    assert client.get("/api/meeting-notes/" + note["id"]).json()["summary"] == "## 한 줄 요약\n출시 날짜을"
    assert "- 엑시키 → 맥스위키" in module.meeting_terms_guide([("엑시키", "맥스위키")])
    # Who looks after which subject: kept for the organization and handed to the model after the known facts.
    owners = client.put("/api/meeting-owners", headers=ORIGIN, json={"owners": [
        {"topic": "TMS", "owner": "오 과장"}, {"topic": "TMS", "owner": "오민석 과장"}]}).json()
    assert owners == {"owners": [{"topic": "TMS", "owner": "오민석 과장"}]} == client.get("/api/meeting-owners").json()
    client.post(f"/api/meeting-notes/{note['id']}/summary", headers=ORIGIN)
    assert seen[-1][1].startswith("\n알려진 것:\n- 회의 날짜: 2026-11-27\n") and seen[-1][1].endswith("\n- TMS: 오민석 과장\n")
    assert "- TMS: 오민석 과장" in module.meeting_owners_guide([("TMS", "오민석 과장")])
    assert all(word in module.MEETING_SUMMARY_PROMPT for word in ("`언급 없음`", "`(일 이름) 담당`"))
    assert client.delete("/api/meeting-notes/" + note["id"], headers=ORIGIN).status_code == 204
    assert client.get("/api/meeting-notes").json()["notes"] == []
