"""单循环 agent 走完整外壳：路由层 → AgentService → loop engine → runner → 真实工具 → StreamAdapter → 落库 / 计费。

模型换成按脚本输出的 SDK 事件流（tests/test_agent/test_file_body_resume.ScriptedModel），工具调用走 SDK Agent 上
真实的 FunctionTool（write_chapter / edit_file 等）。覆盖：整章替换与 edit_file 的 diff / 撤销元数据、撤销接口、
作者停止（有无产出的计费与 stop_outcome 回执）、请求时限、工具轮数耗尽的失控退还。正文是合成文字，不调用付费模型。
"""

from __future__ import annotations

import asyncio
import json
from typing import Any
from unittest.mock import patch
from uuid import uuid4

import pytest
from httpx import AsyncClient
from sqlmodel import Session, select
from starlette.requests import Request

import api.agent as agent_api
from models import ChatMessage, ChatSession, File, Project, User
from services.core.auth_service import hash_password
from services.features.file_version_service import FileVersionService
from tests.test_agent.test_file_body_resume import Reply, ScriptedModel

pytestmark = [pytest.mark.e2e, pytest.mark.usefixtures("writing_prompt_configs")]

_SYNTHETIC_REQUEST = Request({"type": "http", "headers": []})
NEW_BODY = "\n".join(f"第{index}段合成新稿，只用于核对单循环外壳。" for index in range(1, 6))


def _parse_sse(text: str) -> list[tuple[str, dict]]:
    events: list[tuple[str, dict]] = []
    for chunk in text.split("\n\n"):
        name, payload = "", {}
        for line in chunk.splitlines():
            if line.startswith("event:"):
                name = line.split(":", 1)[1].strip()
            elif line.startswith("data:"):
                payload = json.loads(line.split(":", 1)[1].strip())
        if name:
            events.append((name, payload))
    return events


@pytest.fixture
def shell_db(monkeypatch, db_session):
    """服务与工具自己开的 session 落在测试库上；不记模型用量。"""
    import database
    from services.features.activation_event_service import activation_event_service

    engine = db_session.get_bind()

    def get_session():
        session = Session(engine)
        try:
            yield session
        finally:
            session.close()

    monkeypatch.setattr(database, "get_session", get_session)
    monkeypatch.setattr(database, "create_session", lambda: Session(engine))
    monkeypatch.setattr("agent.service.create_session", lambda: Session(engine))
    monkeypatch.setattr(activation_event_service, "record_ai_write_accepted", lambda *_a, **_k: None)
    return engine


@pytest.fixture
def scripted():
    """把模型换成脚本：run 的每次模型调用按 Reply 输出，工具真实执行。"""

    def install(model: ScriptedModel):
        return model.patches()

    return install


async def _login(client: AsyncClient, db_session: Session) -> tuple[User, str, Project]:
    suffix = uuid4().hex[:8]
    user = User(
        username=f"loop_shell_{suffix}",
        email=f"loop_shell_{suffix}@example.com",
        hashed_password=hash_password("password123"),
        email_verified=True,
        is_active=True,
    )
    db_session.add(user)
    db_session.commit()
    project = Project(name="Loop Shell", owner_id=user.id, project_type="novel")
    db_session.add(project)
    db_session.commit()
    login = await client.post("/api/auth/login", data={"username": user.username, "password": "password123"})
    assert login.status_code == 200
    return user, login.json()["access_token"], project


def _ai_chapter(db_session: Session, project: Project, title: str, content: str) -> File:
    file = File(project_id=project.id, title=title, content=content, file_type="draft")
    db_session.add(file)
    db_session.flush()
    FileVersionService().create_version(
        db_session, file.id, content, change_type="create", change_source="ai", commit=False, skip_quota=True
    )
    db_session.commit()
    db_session.refresh(file)
    return file


def _assistant_row(db_session: Session, project: Project) -> ChatMessage:
    db_session.expire_all()
    rows = db_session.exec(select(ChatMessage).where(ChatMessage.role == "assistant")).all()
    [row] = [r for r in rows if r.session_id]  # 每个用例一个会话、一条助手消息
    return row


def _content(db_session: Session, file_id: str) -> str:
    db_session.expire_all()
    return db_session.get(File, file_id).content or ""


async def _post(client: AsyncClient, token: str, project: Project, message: str):
    return await client.post(
        "/api/v1/agent/stream",
        json={"project_id": project.id, "message": message},
        headers={"Authorization": f"Bearer {token}"},
    )


@pytest.mark.asyncio
async def test_concurrent_project_threads_stop_before_first_token_and_keep_distinct_history(
    client, db_session, shell_db, scripted
):
    user, token, project = await _login(client, db_session)
    second = Project(name="海上灯塔", owner_id=user.id, project_type="novel")
    db_session.add(second)
    db_session.flush()
    threads = [
        ChatSession(user_id=user.id, project_id=book.id, is_active=index != 1)
        for index, book in enumerate((project, project, second))
    ]
    db_session.add_all(threads)
    db_session.commit()
    headers = {
        "Authorization": f"Bearer {token}",
        "X-Client-Detach-Contract": "1",
        "X-Client-Stop-Contract": "1",
    }
    started = [asyncio.Event() for _ in threads]
    finish = asyncio.Event()
    turns = [
        {"project_id": thread.project_id, "session_id": thread.id, "message": f"私有主题{index}"}
        for index, thread in enumerate(threads)
    ]
    model = ScriptedModel(runs=[
        [Reply(text="" if index == 1 else f"独立回复{index}", before=event.set, hang=finish)]
        for index, event in enumerate(started)
    ])
    patches = scripted(model)
    tasks = []
    url = "/api/v1/agent"
    with patches[0], patches[1], patches[2], patches[3]:
        try:
            for turn, entered in zip(turns, started, strict=True):
                tasks.append(asyncio.create_task(client.post(
                    f"{url}/stream", json=turn, headers={**headers, "X-Client-Run-Token": str(uuid4())},
                )))
                await asyncio.wait_for(entered.wait(), 8)
            status = await client.get(f"{url}/runs/status", headers=headers)
            runs = {run["session_id"]: run for run in status.json()["runs"]}
            assert set(runs) == {thread.id for thread in threads}
            for thread in threads:
                assert runs[thread.id]["project_id"] == thread.project_id
            focused = await client.get(
                f"{url}/runs/status", params={"session_id": threads[1].id}, headers=headers,
            )
            [target] = focused.json()["runs"]
            assert target["session_id"] == threads[1].id
            busy = await client.post(f"{url}/stream", json=turns[0], headers=headers)
            assert busy.status_code == 409 and busy.json()["error_code"] == "ERR_SESSION_BUSY"
            stop = await client.post(
                f"{url}/stop", json={"agent_run_id": target["agent_run_id"]}, headers=headers,
            )
            assert stop.json()["stop_requested"] is True
            stopped = await asyncio.wait_for(asyncio.shield(tasks[1]), 4)
            assert any(
                name == "done" and payload.get("stop_reason") == "user_stopped"
                for name, payload in _parse_sse(stopped.text)
            )
            assert model.closed_early_count == 1
            assert not tasks[0].done() and not tasks[2].done()
        finally:
            finish.set()
            responses = await asyncio.gather(*tasks)
            await asyncio.gather(*agent_api._round_outcome_tasks)
    for index, response in enumerate(responses):
        assert response.status_code == 200
        thread_id = threads[index].id
        rows = db_session.exec(select(ChatMessage).where(ChatMessage.session_id == thread_id)).all()
        assert len(rows) == 2
        messages = {row.role: row for row in rows}
        assert messages["user"].content == turns[index]["message"]
        if index == 1:
            assert json.loads(messages["assistant"].message_metadata)["stop_reason"] == "user_stopped"
        else:
            assert messages["assistant"].content == f"独立回复{index}"
        for other in range(len(threads)):
            if other != index:
                assert turns[other]["message"] not in str(model.run_inputs[index])


@pytest.mark.asyncio
async def test_parallel_chapter_rewrite_cannot_rebase_onto_another_threads_edit(
    client, db_session, shell_db, scripted
):
    user, token, project = await _login(client, db_session)
    chapter = _ai_chapter(db_session, project, "第1章 雨夜", "雨下了一夜。\n灯一直亮着。")
    threads = [ChatSession(user_id=user.id, project_id=project.id, is_active=active) for active in (True, False)]
    db_session.add_all(threads)
    db_session.commit()
    ready, resume = asyncio.Event(), asyncio.Event()
    model = ScriptedModel(runs=[
        [
            Reply(text="", tools=(("read_files", {"ids": [chapter.id]}),)),
            Reply(text="", before=ready.set, hang=resume, tools=(("write_chapter", {
                "chapter": 1, "title": "雨夜", "file_type": "draft",
            }),)),
            Reply(text=f"<file>\n{NEW_BODY}\n</file>\n"),
        ],
        [
            Reply(text="", tools=(("read_files", {"ids": [chapter.id]}),)),
            Reply(text="", tools=(("edit_file", {
                "id": chapter.id, "edits": [{"op": "replace", "old": "灯一直亮着。", "new": "灯熄了。"}],
            }),)),
            Reply(text="改好了第二句。"),
        ],
    ])

    async def send(thread, message):
        return await client.post(
            "/api/v1/agent/stream",
            json={"project_id": project.id, "session_id": thread.id, "message": message},
            headers={"Authorization": f"Bearer {token}"},
        )

    patches = scripted(model)
    with patches[0], patches[1], patches[2], patches[3]:
        pending = asyncio.create_task(send(threads[0], "重新写第一章"))
        try:
            await asyncio.wait_for(ready.wait(), 8)
            other = await send(threads[1], "让灯熄灭")
            assert "event: file_edit_end" in other.text
        finally:
            resume.set()
            first = await pending
    assert first.status_code == 200
    assert _content(db_session, chapter.id) == "雨下了一夜。\n灯熄了。"
    assert model.errors("stale_content")


@pytest.mark.asyncio
async def test_fork_attachment_reads_stop_at_anchor_and_never_mix_sibling_threads(
    client, db_session, shell_db, scripted,
):
    from agent.loop.turn_context import build_loop_turn_context
    from agent.tools.mcp_tools import _read_files_sync
    from agent.tools.tool_context import AgentRequestContext
    user, token, project = await _login(client, db_session)
    scope = {"user_id": user.id, "project_id": project.id}
    source = ChatSession(**scope)
    sibling = ChatSession(**scope, is_active=False, kind="temporary", parent_session_id=source.id)
    db_session.add_all([source, sibling])
    db_session.commit()
    headers = {"Authorization": f"Bearer {token}"}
    uploads = []
    model = ScriptedModel(runs=[[Reply(text="已阅读。")], [Reply(text="已阅读。")]])
    patches = scripted(model)
    with patches[0], patches[1], patches[2], patches[3]:
        for index in range(2):
            upload = await client.post(
                f"/api/v1/projects/{project.id}/chat-attachments",
                files={"file": (f"文档{index}.txt", f"独立内容{index}".encode())}, headers=headers,
            )
            uploads.append(upload.json())
            sent = await client.post(
                "/api/v1/agent/stream",
                json={
                    "project_id": project.id, "session_id": source.id, "message": f"阅读文档{index}",
                    "metadata": {"chat_attachment_ids": [uploads[index]["id"]]},
                },
                headers=headers,
            )
            assert "event: done" in sent.text
    anchor = db_session.exec(select(ChatMessage).where(
        ChatMessage.session_id == source.id, ChatMessage.content == "阅读文档0",
    )).one()
    fork = await client.post(
        f"/api/v1/chat/session/{project.id}/history/{source.id}/branch",
        json={"mode": "through", "title": "试验", "message_id": anchor.id}, headers=headers,
    )
    branch_id = fork.json()["session"]["id"]
    for thread_id, expected in ((source.id, {0, 1}), (sibling.id, set()), (branch_id, {0})):
        turn = build_loop_turn_context(db_session, **scope, metadata={}, language="zh", chat_session_id=thread_id)
        assert set(turn.chat_attachment_ids) == {uploads[i]["id"] for i in expected}
        context = AgentRequestContext(session=db_session, **scope, chat_attachment_ids=turn.chat_attachment_ids)
        for index, item in enumerate(uploads):
            result = _read_files_sync({"ids": [item["entries"][0]["id"]]}, context)
            assert (f"独立内容{index}" in str(result)) == (index in expected)


@pytest.mark.asyncio
async def test_project_memory_write_consent_expires_after_one_turn(client, db_session, shell_db, scripted):
    user, token, project = await _login(client, db_session)
    thread = ChatSession(user_id=user.id, project_id=project.id)
    db_session.add(thread)
    db_session.commit()
    summaries = ["讨论中的想法", "作者确认的梗概", "另一种假设"]
    model = ScriptedModel(runs=[
        [Reply(text="", tools=(("update_project", {"summary": summary}),)), Reply(text="继续讨论。")]
        for summary in summaries
    ])
    patches = scripted(model)
    with patches[0], patches[1], patches[2], patches[3]:
        for index, metadata in enumerate(({}, {"allow_project_memory_write": True}, {})):
            response = await client.post(
                "/api/v1/agent/stream",
                json={
                    "project_id": project.id, "session_id": thread.id,
                    "message": summaries[index], "metadata": metadata,
                },
                headers={"Authorization": f"Bearer {token}"},
            )
            assert response.status_code == 200
            db_session.refresh(project)
            assert (project.summary or "") == (summaries[1] if index else "")
    assert len(model.errors("tool_not_found")) == 2
    for row in db_session.exec(select(ChatMessage).where(ChatMessage.session_id == thread.id)).all():
        assert "allow_project_memory_write" not in (row.message_metadata or "")


@pytest.mark.asyncio
async def test_concurrent_memory_updates_protect_overlapping_fields_and_allow_distinct_edits(
    client, db_session, shell_db,
):
    from agent.tools.tool_context import AgentRequestContext

    user, _, project = await _login(client, db_session)
    original = {"summary": project.summary, "writing_style": project.writing_style}
    context = AgentRequestContext(
        user_id=user.id, project_id=project.id, project_snapshot=original.copy(), allow_project_memory_write=True,
    )
    with Session(shell_db) as other:
        other_project = other.get(Project, project.id)
        other_project.summary = "另一会话确认的新梗概"
        other.commit()
    with Session(shell_db) as session:
        executor = context.executor(session)
        executor.update_project_status(project.id, writing_style="白描")
        with pytest.raises(ValueError, match="未覆盖"):
            executor.update_project_status(project.id, summary="旧构想")
    db_session.refresh(project)
    assert project.summary == "另一会话确认的新梗概"
    assert project.writing_style == "白描"


@pytest.mark.asyncio
@pytest.mark.parametrize("kind", ["temporary", "branch"])
async def test_discussions_allow_reads_but_deny_model_injected_writes(
    client, db_session, shell_db, scripted, kind
):
    user, token, project = await _login(client, db_session)
    chapter = _ai_chapter(db_session, project, "第1章 雨夜", "地上的积水。")
    thread = ChatSession(user_id=user.id, project_id=project.id, kind=kind)
    db_session.add(thread)
    db_session.commit()
    model = ScriptedModel(runs=[[
        Reply(text="", tools=(("read_files", {"ids": [chapter.id]}),)),
        Reply(text="", tools=(
            ("edit_file", {"id": chapter.id, "edits": [{"op": "append", "new": "试验"}]}),
            ("update_project", {"title": "试验"}),
        )),
        Reply(text="以下是讨论稿。"),
    ]])
    patches = scripted(model)
    with patches[0], patches[1], patches[2], patches[3]:
        response = await client.post(
            "/api/v1/agent/stream",
            json={
                "project_id": project.id, "session_id": thread.id, "message": "推演故事",
                "metadata": {"allow_project_memory_write": True},
            },
            headers={"Authorization": f"Bearer {token}"},
        )
    assert response.status_code == 200
    assert _content(db_session, chapter.id) == "地上的积水。"
    db_session.refresh(project)
    assert project.name == "Loop Shell"
    assert model.tool_calls[0].output["status"] == "success"
    assert len(model.errors("tool_not_found")) == 2


@pytest.mark.asyncio
@pytest.mark.parametrize(("file_type", "record"), [
    ("character", None),
    ("lore", None),
    ("document", None),
    ("document", {"kind": "thread", "chapter": "第3章"}),
    ("document", {"kind": "event", "chapter": "第2章", "date": "冬至"}),
    ("document", {"kind": "relationship", "from": "林岚", "to": "沈舟"}),
])
async def test_ai_created_records_reach_workbench_tree(client, db_session, shell_db, scripted, file_type, record):
    _, token, project = await _login(client, db_session)
    metadata = {"folio_status": "discussion"}
    body = "林岚曾在冬至替沈舟守塔。"
    if record:
        metadata["story_intelligence"] = {**record, "summary": body}
    model = ScriptedModel(runs=[[
        Reply(text="", tools=(("create_file", {
            "title": "守塔之约", "file_type": file_type, "metadata": metadata,
        }),)),
        Reply(text=f"<file>\n{body}\n</file>\n已保存。"),
    ]])
    patches = scripted(model)
    with patches[0], patches[1], patches[2], patches[3]:
        response = await _post(client, token, project, "在当前作品中单独创建守塔之约。")
    assert any(name == "done" and data["file_mutated"] for name, data in _parse_sse(response.text))
    headers = {"Authorization": f"Bearer {token}"}
    tree = await client.get(f"/api/v1/projects/{project.id}/file-tree", headers=headers)
    pending = tree.json()["tree"]
    files = []
    while pending:
        node = pending.pop()
        pending.extend(node.get("children") or [])
        if node["title"] == "守塔之约":
            files.append(node)
    [saved] = files
    assert saved["file_type"] == file_type
    assert saved["metadata"]["folio_status"] == "discussion"
    if record:
        story = saved["metadata"]["story_intelligence"]
        assert story.items() >= {**record, "state": "open", "summary": body}.items()
    result = await client.get(f"/api/v1/files/{saved['id']}", headers=headers)
    assert body in result.json()["content"]


@pytest.mark.asyncio
async def test_separate_candidate_preserves_canon(client, db_session, shell_db, scripted):
    user, token, project = await _login(client, db_session)
    original = File(
        project_id=project.id, user_id=user.id, title="守灯人", file_type="character",
        content="守灯人的左手有旧伤。", file_metadata='{"folio_status":"canon"}',
    )
    db_session.add(original)
    db_session.commit()
    model = ScriptedModel(runs=[[
        Reply(text="", tools=(("read_files", {"ids": [original.id]}),)),
        Reply(text="", tools=(("create_file", {
            "title": "守灯人候选动机", "file_type": "document", "metadata": {"folio_status": "candidate"},
        }),)),
        Reply(text="<file>\n左手旧伤可能与海难有关，尚未确认。\n</file>\n候选稿已另存。"),
    ]])
    patches = scripted(model)
    with patches[0], patches[1], patches[2], patches[3]:
        response = await _post(client, token, project, "保留守灯人的原始设定，单独建一份候选动机文档。")
    events = _parse_sse(response.text)
    assert any(name == "done" and data["file_mutated"] for name, data in events)
    db_session.refresh(original)
    assert original.content == "守灯人的左手有旧伤。"
    assert json.loads(original.file_metadata)["folio_status"] == "canon"
    candidate = db_session.exec(select(File).where(
        File.project_id == project.id, File.title == "守灯人候选动机"
    )).one()
    assert "海难" in candidate.content
    assert json.loads(candidate.file_metadata)["folio_status"] == "candidate"


@pytest.mark.asyncio
async def test_loop_author_material_source_is_copied_exactly_and_charged(
    client: AsyncClient, db_session: Session, shell_db, scripted
):
    """HTTP raw message -> SDK tool -> real create -> SSE/history keeps exact author bytes."""
    from services.quota_service import quota_service

    _user, token, project = await _login(client, db_session)
    source = (
        "《旧港残信》三章大纲\n"
        "第一章 退信：邮局分拣员苏砚收到一封旧信。\n"
        "第二章 暗格：苏砚找到钟表行学徒陈默。\n\n"
        "陈默：28岁，话少手稳，对十年前的火灾讳莫如深。"
    )
    message = f"请把下面资料保存到项目中，保持原样：\n\n{source}\n\n保存后先别续写。"
    model = ScriptedModel(
        runs=[[
            Reply(
                text="",
                tools=(("create_file", {"title": "旧港残信", "file_type": "outline", "source_text": source}),),
            ),
            Reply(text="资料已按作者原文保存。"),
        ]]
    )

    real_release = quota_service.release_ai_conversation
    patches = scripted(model)
    with patches[0], patches[1], patches[2], patches[3], patch.object(
        quota_service, "release_ai_conversation", side_effect=real_release
    ) as release:
        response = await _post(client, token, project, message)

    events = _parse_sse(response.text)
    names = [name for name, _ in events]
    assert response.status_code == 200
    assert "error" not in names and names.count("done") == 1
    assert "quota_refunded" not in names
    release.assert_not_called()
    [tool_result] = [payload for name, payload in events if name == "tool_result"]
    assert tool_result["status"] == "success"
    assert tool_result["data"]["source_copied"] is True
    assert tool_result["data"]["body_saved"] is True
    assert tool_result["data"]["content"] == source
    done = [payload for name, payload in events if name == "done"][0]
    assert done["file_mutated"] is True

    [saved] = db_session.exec(
        select(File).where(File.project_id == project.id, File.title == "旧港残信", File.is_deleted.is_(False))
    ).all()
    assert saved.file_type == "outline"
    assert saved.content == source

    row = _assistant_row(db_session, project)
    [card] = [call for call in json.loads(row.tool_calls) if call["name"] == "create_file"]
    assert card["arguments"]["source_text"] == source
    assert card["result"]["source_copied"] is True
    assert card["result"]["body_saved"] is True
    assert card["result"]["content"] == source


# ---------------------------------------------------------------------------
# diff / 撤销元数据
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_loop_chapter_replacement_round_persists_an_undoable_card_and_is_charged(
    client: AsyncClient, db_session: Session, shell_db, scripted
):
    from services.quota_service import quota_service

    user, token, project = await _login(client, db_session)
    one = _ai_chapter(db_session, project, "剑来 - 第1章 雨夜", "合成第一章原文。")
    three = _ai_chapter(db_session, project, "剑来 - 第3章 灯塔", "合成第三章原文。")
    model = ScriptedModel(runs=[[
        Reply(text="", tools=(("write_chapter", {"chapter": 3, "title": "第3章 雾散", "file_type": "draft"}),)),
        Reply(text=f"<file>\n{NEW_BODY}\n</file>\n第三章换好了。"),
    ]])

    real_release = quota_service.release_ai_conversation
    patches = scripted(model)
    with patches[0], patches[1], patches[2], patches[3], patch.object(
        quota_service, "release_ai_conversation", side_effect=real_release
    ) as release:
        response = await _post(client, token, project, "把第三章换成新稿并改名雾散")

    events = _parse_sse(response.text)
    names = [name for name, _ in events]
    assert "error" not in names and names.count("done") == 1
    release.assert_not_called()
    [edit_end] = [payload for name, payload in events if name == "file_edit_end"]
    assert edit_end["content_changed"] is True
    assert edit_end.get("original_content") is None
    assert edit_end.get("new_content") is None
    done = [payload for name, payload in events if name == "done"][0]
    assert done["file_mutated"] is True
    assert _content(db_session, one.id) == "合成第一章原文。"
    assert _content(db_session, three.id).rstrip("\n") == NEW_BODY
    db_session.expire_all()
    assert db_session.get(File, three.id).title == "剑来 - 第3章 雾散"

    row = _assistant_row(db_session, project)
    [card] = [call for call in json.loads(row.tool_calls) if call["name"] == "write_chapter"]
    assert card["result"]["action"] == "replaced" and card["result"]["body_saved"] is True
    assert card["result"]["title_changed"] is True
    undo = card["result"]["undo"]
    assert undo["before_title"] == "剑来 - 第3章 灯塔"

    # 撤销接口按卡上的锚点同时恢复原稿正文与改名前标题，并把这张卡标成已撤销。
    rollback = await client.post(
        f"/api/v1/files/{three.id}/versions/{undo['before_version_number']}/rollback",
        json={
            "expected_updated_at": undo["expected_after_updated_at"],
            "chat_message_id": row.id,
            "tool_use_id": card["id"],
        },
        headers={"Authorization": f"Bearer {token}"},
    )
    assert rollback.status_code == 200, rollback.text
    assert rollback.json()["undo_recorded"] is True
    assert _content(db_session, three.id) == "合成第三章原文。"
    db_session.expire_all()
    assert db_session.get(File, three.id).title == "剑来 - 第3章 灯塔"


@pytest.mark.asyncio
async def test_loop_edit_file_round_persists_undo_metadata(
    client: AsyncClient, db_session: Session, shell_db, scripted
):
    _user, token, project = await _login(client, db_session)
    chapter = _ai_chapter(db_session, project, "第1章 雨夜", "雨下了一夜。\n灯一直亮着。")
    model = ScriptedModel(runs=[[
        Reply(text="", tools=(("read_files", {"ids": [chapter.id]}),)),
        Reply(text="", tools=(("edit_file", {"id": chapter.id, "edits": [{"op": "replace", "old": "灯一直亮着。", "new": "灯熄了。"}]}),)),
        Reply(text="改好了第二句。"),
    ]])

    patches = scripted(model)
    with patches[0], patches[1], patches[2], patches[3]:
        response = await _post(client, token, project, "把第二句改成灯熄了")

    names = [name for name, _ in _parse_sse(response.text)]
    assert "file_edit_end" in names and "error" not in names
    assert _content(db_session, chapter.id) == "雨下了一夜。\n灯熄了。"
    row = _assistant_row(db_session, project)
    [card] = [call for call in json.loads(row.tool_calls) if call["name"] == "edit_file"]
    assert isinstance(card["result"]["undo"]["before_version_number"], int)
    assert card["result"]["undo"]["expected_after_updated_at"]


# ---------------------------------------------------------------------------
# 停止、时限、失控退还
# ---------------------------------------------------------------------------


async def _start(db_session: Session, user: User, project: Project, message: str):
    body = agent_api.AgentRequest(project_id=str(project.id), message=message)
    return await agent_api.stream_request(
        _SYNTHETIC_REQUEST, body=body, session=db_session, current_user=user, accept_language=None, _rate_limit=0
    )


async def _read_until(iterator: Any, event_name: str, received: list[str]) -> None:
    while True:
        frame = await asyncio.wait_for(iterator.__anext__(), timeout=10)
        received.append(frame)
        if frame.startswith(f"event: {event_name}"):
            return


@pytest.mark.asyncio
@pytest.mark.parametrize("wrote_body", [False, True])
async def test_loop_author_stop_settles_billing_and_records_the_stop_outcome(
    client: AsyncClient, db_session: Session, shell_db, scripted, wrote_body
):
    from services.quota_service import quota_service

    user, _token, project = await _login(client, db_session)
    hang = asyncio.Event()
    if wrote_body:
        replies = [
            Reply(text="", tools=(("write_chapter", {"chapter": 1, "title": "雨夜", "file_type": "draft"}),)),
            Reply(text=f"<file>\n{NEW_BODY}\n</file>\n", hang=hang),
        ]
        wait_for = "file_content_end"
    else:
        replies = [Reply(text="我先看一下。", hang=hang)]
        wait_for = "content"
    model = ScriptedModel(runs=[replies])

    real_release = quota_service.release_ai_conversation
    patches = scripted(model)
    received: list[str] = []
    with patches[0], patches[1], patches[2], patches[3], patch.object(
        quota_service, "release_ai_conversation", side_effect=real_release
    ) as release:
        response = await _start(db_session, user, project, "写第一章")
        iterator = response.body_iterator
        await _read_until(iterator, wait_for, received)
        stopped = await agent_api.stop_stream(
            body=agent_api.StopRequest(agent_run_id=response.headers["X-Agent-Run-ID"]),
            current_user=user,
            _rate_limit=0,
        )
        assert stopped.stop_requested is True
        received.extend([frame async for frame in iterator])
        await asyncio.gather(*agent_api._round_outcome_tasks)

    events = _parse_sse("".join(received))
    done = [payload for name, payload in events if name == "done"][-1]
    assert done["stop_reason"] == "user_stopped"
    assert done["charged"] is True
    assert done["produced_output"] is wrote_body
    row = _assistant_row(db_session, project)
    metadata = json.loads(row.message_metadata)
    assert metadata["engine"] == "loop" and metadata["stop_reason"] == "user_stopped"
    outcome = metadata["stop_outcome"]
    assert outcome["reason"] == "user_stopped"
    release.assert_not_called()
    assert [payload for name, payload in events if name == "quota_refunded"] == []
    assert outcome["charged"] is True and outcome["saved_output"] is wrote_body
    if wrote_body:
        [written] = outcome["written_files"]
        assert written["title"] == "第1章 雨夜" and written["words"] > 0


@pytest.mark.asyncio
async def test_loop_wall_clock_deadline_after_model_start_is_charged(
    client: AsyncClient, db_session: Session, shell_db, scripted, monkeypatch
):
    from services.quota_service import quota_service

    user, _token, project = await _login(client, db_session)
    monkeypatch.setattr(agent_api, "AGENT_RUN_WALL_CLOCK_TIMEOUT_S", 0.5)
    monkeypatch.setattr(agent_api, "AGENT_SSE_HEARTBEAT_INTERVAL_S", 0.1)
    model = ScriptedModel(runs=[[Reply(text="", hang=asyncio.Event())]])

    real_release = quota_service.release_ai_conversation
    patches = scripted(model)
    with patches[0], patches[1], patches[2], patches[3], patch.object(
        quota_service, "release_ai_conversation", side_effect=real_release
    ) as release:
        response = await _start(db_session, user, project, "写第一章")
        text = "".join([frame async for frame in response.body_iterator])
        await asyncio.gather(*agent_api._round_outcome_tasks)

    assert "ERR_AGENT_RUN_TIMEOUT" in text
    release.assert_not_called()
    assert "event: quota_refunded" not in text


@pytest.mark.asyncio
async def test_loop_tool_turn_exhaustion_without_writes_is_charged_after_model_start(
    client: AsyncClient, db_session: Session, shell_db, scripted
):
    from services.quota_service import quota_service

    _user, token, project = await _login(client, db_session)
    chapter = _ai_chapter(db_session, project, "第1章 雨夜", "合成第一章原文。")
    model = ScriptedModel(runs=[[
        Reply(text="", tools=(("read_files", {"ids": [chapter.id]}),), exceeds_max_turns=True),
    ]])

    real_release = quota_service.release_ai_conversation
    patches = scripted(model)
    with patches[0], patches[1], patches[2], patches[3], patch.object(
        quota_service, "release_ai_conversation", side_effect=real_release
    ) as release:
        response = await _post(client, token, project, "把所有章节都检查一遍")

    events = _parse_sse(response.text)
    [card] = [payload for name, payload in events if name == "iteration_exhausted"]
    assert card["layer"] == "tool_call" and card.get("last_agent") in (None, "")
    release.assert_not_called()
    assert [payload for name, payload in events if name == "quota_refunded"] == []


@pytest.mark.asyncio
async def test_loop_steering_during_a_run_is_taken_up_in_the_same_turn(
    client: AsyncClient, db_session: Session, shell_db, scripted
):
    user, token, project = await _login(client, db_session)
    hang = asyncio.Event()
    model = ScriptedModel(runs=[
        [Reply(text="我先想想第一章的开头。", hang=hang)],
        [Reply(text="好的，改成先写第二章的提纲。")],
    ])

    patches = scripted(model)
    received: list[str] = []
    with patches[0], patches[1], patches[2], patches[3]:
        response = await _start(db_session, user, project, "写第一章")
        iterator = response.body_iterator
        await _read_until(iterator, "content", received)
        [session_id] = [payload["session_id"] for name, payload in _parse_sse("".join(received)) if name == "session_started"]
        steer = await client.post(
            "/api/v1/agent/steer",
            json={"session_id": session_id, "message": "先别写第一章，改写第二章提纲"},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert steer.status_code == 200, steer.text
        hang.set()
        received.extend([frame async for frame in iterator])

    events = _parse_sse("".join(received))
    names = [name for name, _ in events]
    assert "steering_received" in names and names.count("done") == 1
    # 插话让同一个 agent 在本轮再跑一次：第二次 run 的输入里有作者插的话。
    assert len(model.run_inputs) == 2
    assert "先别写第一章，改写第二章提纲" in json.dumps(model.run_inputs[1], ensure_ascii=False)
    db_session.expire_all()
    rows = db_session.exec(select(ChatMessage).where(ChatMessage.session_id == session_id)).all()
    assert any(r.role == "user" and "改写第二章提纲" in (r.content or "") for r in rows)


@pytest.mark.asyncio
@pytest.mark.parametrize("ending", ["user_stopped", "client_disconnected", "deadline"])
async def test_loop_replacement_cut_off_mid_body_leaves_the_chapter_and_is_charged(
    client: AsyncClient, db_session: Session, shell_db, scripted, monkeypatch, ending
):
    """整章替换的正文流到一半就停止 / 断线 / 到时：原文不变（覆盖保护），但已进入模型执行仍照常计费。"""
    from services.quota_service import quota_service

    user, _token, project = await _login(client, db_session)
    three = _ai_chapter(db_session, project, "第3章 灯塔", "合成第三章原文。")
    if ending == "deadline":
        monkeypatch.setattr(agent_api, "AGENT_RUN_WALL_CLOCK_TIMEOUT_S", 1.0)
        monkeypatch.setattr(agent_api, "AGENT_SSE_HEARTBEAT_INTERVAL_S", 0.1)
    hang = asyncio.Event()
    model = ScriptedModel(runs=[[
        Reply(text="", tools=(("write_chapter", {"chapter": 3, "title": "第三章", "file_type": "draft"}),)),
        Reply(text=f"<file>\n{NEW_BODY}\n{NEW_BODY}", hang=hang),
    ]])

    real_release = quota_service.release_ai_conversation
    patches = scripted(model)
    received: list[str] = []
    with patches[0], patches[1], patches[2], patches[3], patch.object(
        quota_service, "release_ai_conversation", side_effect=real_release
    ) as release:
        response = await _start(db_session, user, project, "把第三章换成新稿")
        iterator = response.body_iterator
        await _read_until(iterator, "file_content", received)
        if ending == "user_stopped":
            stopped = await agent_api.stop_stream(
                body=agent_api.StopRequest(agent_run_id=response.headers["X-Agent-Run-ID"]),
                current_user=user,
                _rate_limit=0,
            )
            assert stopped.stop_requested is True
            received.extend([frame async for frame in iterator])
        elif ending == "client_disconnected":
            await iterator.aclose()
            await asyncio.gather(*agent_api._detached_refund_tasks)
        else:
            received.extend([frame async for frame in iterator])
        await asyncio.gather(*agent_api._round_outcome_tasks)

    assert _content(db_session, three.id) == "合成第三章原文。"
    release.assert_not_called()
    text = "".join(received)
    if ending == "deadline":
        assert "ERR_AGENT_RUN_TIMEOUT" in text
    assert "event: quota_refunded" not in text
    if ending == "user_stopped":
        events = _parse_sse(text)
        done = [payload for name, payload in events if name == "done"][-1]
        assert done["charged"] is True and done["produced_output"] is False
        metadata = json.loads(_assistant_row(db_session, project).message_metadata)
        assert metadata["stop_outcome"]["charged"] is True
        assert metadata["stop_outcome"]["saved_output"] is False


@pytest.mark.asyncio
@pytest.mark.parametrize("ending", ["user_stopped", "client_disconnected"])
async def test_loop_replacement_of_an_empty_chapter_cut_off_mid_body_is_charged(
    client: AsyncClient, db_session: Session, shell_db, scripted, ending
):
    """替换一个已有的空白章节时正文流到一半就停止 / 断线：没有原文要保护，流过的正文照常落库，这一轮计费。"""
    from services.quota_service import quota_service

    user, _token, project = await _login(client, db_session)
    three = _ai_chapter(db_session, project, "第3章 灯塔", "")
    hang = asyncio.Event()
    model = ScriptedModel(runs=[[
        Reply(text="", tools=(("write_chapter", {"chapter": 3, "title": "第三章", "file_type": "draft"}),)),
        Reply(text=f"<file>\n{NEW_BODY}\n{NEW_BODY}", hang=hang),
    ]])

    real_release = quota_service.release_ai_conversation
    patches = scripted(model)
    received: list[str] = []
    with patches[0], patches[1], patches[2], patches[3], patch.object(
        quota_service, "release_ai_conversation", side_effect=real_release
    ) as release:
        response = await _start(db_session, user, project, "写第三章")
        iterator = response.body_iterator
        await _read_until(iterator, "file_content", received)
        if ending == "user_stopped":
            stopped = await agent_api.stop_stream(
                body=agent_api.StopRequest(agent_run_id=response.headers["X-Agent-Run-ID"]),
                current_user=user,
                _rate_limit=0,
            )
            assert stopped.stop_requested is True
            received.extend([frame async for frame in iterator])
        else:
            await iterator.aclose()
            await asyncio.gather(*agent_api._detached_refund_tasks)
        await asyncio.gather(*agent_api._round_outcome_tasks)

    for _ in range(50):
        if _content(db_session, three.id).strip():
            break
        await asyncio.sleep(0.05)
    assert "第1段合成新稿" in _content(db_session, three.id)
    release.assert_not_called()
    assert "event: quota_refunded" not in "".join(received)


@pytest.mark.asyncio
@pytest.mark.parametrize("ending", ["user_stopped", "client_disconnected"])
async def test_loop_replacement_committed_while_the_round_is_cut_off_is_charged(
    client: AsyncClient, db_session: Session, shell_db, scripted, ending
):
    """正文已写到 </file>、整章替换正在落库时停止 / 断线：保存照常完成，这一轮按已写入计费。"""
    import threading

    from agent.stream_adapter import StreamAdapter
    from services.quota_service import quota_service

    user, _token, project = await _login(client, db_session)
    three = _ai_chapter(db_session, project, "第3章 灯塔", "合成第三章原文。")
    save_started = threading.Event()
    allow_save = threading.Event()
    real_replace = StreamAdapter._replace_file_body_sync

    def slow_replace(self, *args, **kwargs):
        save_started.set()
        allow_save.wait(5)
        return real_replace(self, *args, **kwargs)

    model = ScriptedModel(runs=[[
        Reply(text="", tools=(("write_chapter", {"chapter": 3, "title": "第三章", "file_type": "draft"}),)),
        Reply(text=f"<file>\n{NEW_BODY}\n</file>\n第三章换好了。"),
    ]])

    real_release = quota_service.release_ai_conversation
    patches = scripted(model)
    received: list[str] = []
    with patches[0], patches[1], patches[2], patches[3], patch.object(
        quota_service, "release_ai_conversation", side_effect=real_release
    ) as release, patch.object(StreamAdapter, "_replace_file_body_sync", slow_replace):
        response = await _start(db_session, user, project, "把第三章换成新稿")
        iterator = response.body_iterator
        await _read_until(iterator, "file_content", received)
        assert await asyncio.to_thread(save_started.wait, 5)
        if ending == "user_stopped":
            stop = asyncio.create_task(agent_api.stop_stream(
                body=agent_api.StopRequest(agent_run_id=response.headers["X-Agent-Run-ID"]),
                current_user=user,
                _rate_limit=0,
            ))
            await asyncio.sleep(0.05)
            allow_save.set()
            assert (await stop).stop_requested is True
            received.extend([frame async for frame in iterator])
        else:
            await iterator.aclose()
            allow_save.set()
            for _ in range(50):
                if _content(db_session, three.id).rstrip("\n") == NEW_BODY:
                    break
                await asyncio.sleep(0.02)
            await agent_api.wait_for_stream_cleanup(5.0)
        await asyncio.gather(*agent_api._round_outcome_tasks)

    assert _content(db_session, three.id).rstrip("\n") == NEW_BODY
    release.assert_not_called()
    assert "event: quota_refunded" not in "".join(received)
    if ending == "user_stopped":
        metadata = json.loads(_assistant_row(db_session, project).message_metadata)
        assert metadata["stop_outcome"]["charged"] is True


@pytest.mark.asyncio
async def test_loop_stop_after_empty_create_file_reports_charged_and_unwritten_files(
    client: AsyncClient, db_session: Session, shell_db, scripted
):
    """新建空文件后在正文开始前停止：已进入模型执行照常计费，空壳保留并在 done 与 stop_outcome 如实列为 unwritten_files。"""
    from services.quota_service import quota_service

    user, _token, project = await _login(client, db_session)
    hang = asyncio.Event()
    model = ScriptedModel(runs=[[
        Reply(text="", tools=(("create_file", {"title": "世界观设定", "file_type": "outline"}),)),
        Reply(text="", hang=hang),
    ]])

    real_release = quota_service.release_ai_conversation
    patches = scripted(model)
    received: list[str] = []
    with patches[0], patches[1], patches[2], patches[3], patch.object(
        quota_service, "release_ai_conversation", side_effect=real_release
    ) as release:
        response = await _start(db_session, user, project, "新建世界观设定")
        iterator = response.body_iterator
        await _read_until(iterator, "file_created", received)
        stopped = await agent_api.stop_stream(
            body=agent_api.StopRequest(agent_run_id=response.headers["X-Agent-Run-ID"]),
            current_user=user,
            _rate_limit=0,
        )
        assert stopped.stop_requested is True
        received.extend([frame async for frame in iterator])
        await asyncio.gather(*agent_api._round_outcome_tasks)

    events = _parse_sse("".join(received))
    done = [payload for name, payload in events if name == "done"][-1]
    assert done["charged"] is True
    assert done["produced_output"] is False
    assert [item["title"] for item in done["unwritten_files"]] == ["世界观设定"]
    release.assert_not_called()
    assert [payload for name, payload in events if name == "quota_refunded"] == []
    outcome = json.loads(_assistant_row(db_session, project).message_metadata)["stop_outcome"]
    assert outcome["charged"] is True
    assert outcome["saved_output"] is False
    assert [item["title"] for item in outcome["unwritten_files"]] == ["世界观设定"]


@pytest.mark.asyncio
@pytest.mark.parametrize("error_kind", ["mid_stream_503", "context_400"])
async def test_loop_unrecovered_upstream_model_error_is_refunded_even_after_text(
    client: AsyncClient, db_session: Session, shell_db, monkeypatch, error_kind
):
    """主备均挂或 4xx 上游模型报错终止整轮（即使已流出正文）：退还额度并补发 quota_refunded(kind=error)。"""
    import httpx
    import openai

    from agent.core import llm_failover
    from agent.runtime.types import TextDelta
    from services.quota_service import quota_service
    from services.usage.cost_budget import notify_model_transport_start

    monkeypatch.delenv("REDIS_URL", raising=False)
    monkeypatch.setenv("LLM_PRIMARY_PROVIDER", "minimax")
    monkeypatch.setenv("MINIMAX_API_KEY", "synthetic-minimax")
    monkeypatch.delenv("LLM_BACKUP_PROVIDER", raising=False)
    llm_failover.reset_failover_state()

    req = httpx.Request("POST", "https://llm.test")
    exc = (
        openai.InternalServerError("503", response=httpx.Response(503, request=req), body=None)
        if error_kind == "mid_stream_503"
        else openai.BadRequestError("context length exceeded", response=httpx.Response(400, request=req), body=None)
    )

    class _FailingAdapter:
        async def stream_turn(self, _turn_input, *, provider, client):
            del provider, client
            notify_model_transport_start()
            if error_kind == "mid_stream_503":
                yield TextDelta(delta="已经流出的正文" * 20)
            raise exc

    _user, token, project = await _login(client, db_session)
    real_release = quota_service.release_ai_conversation
    with (
        patch("agent.runtime.failover_client.adapter_for_provider", return_value=_FailingAdapter()),
        patch("agent.runtime.usage_metering.schedule_llm_usage_record"),
        patch.object(quota_service, "release_ai_conversation", side_effect=real_release) as release,
    ):
        response = await _post(client, token, project, "写第一章")
    llm_failover.reset_failover_state()

    events = _parse_sse(response.text)
    [err_frame] = [payload for name, payload in events if name == "error"]
    assert err_frame["refundable"] is True
    assert [payload for name, payload in events if name == "quota_refunded"] == [{"refunded": True, "kind": "error"}]
    release.assert_called_once()


@pytest.mark.asyncio
async def test_loop_round_keeps_writing_and_saves_history_after_the_connection_is_lost(
    client: AsyncClient, db_session: Session, shell_db, scripted
):
    """断线续跑走完整外壳：连接断在第一章写完之后，模型接着写的第二章照常落库，历史保存、计费一次，
    会话与账号名额释放（下一轮能正常开始）。"""
    from services.quota_service import quota_service

    user, token, project = await _login(client, db_session)
    hang = asyncio.Event()
    second_body = "\n".join(f"第二章第{index}段合成新稿，断线之后才写。" for index in range(1, 5))
    detached_when_second_chapter_started: list[bool] = []
    model = ScriptedModel(runs=[
        [
            Reply(text="", tools=(("write_chapter", {"chapter": 1, "title": "雨夜", "file_type": "draft"}),)),
            Reply(text=f"<file>\n{NEW_BODY}\n</file>\n", hang=hang),
        ],
        [
            Reply(
                text="",
                tools=(("write_chapter", {"chapter": 2, "title": "灯塔", "file_type": "draft"}),),
                before=lambda: detached_when_second_chapter_started.append(response._relay.detached),
            ),
            Reply(text=f"<file>\n{second_body}\n</file>\n两章都写好了。"),
        ],
    ])

    real_release = quota_service.release_ai_conversation
    patches = scripted(model)
    received: list[str] = []
    with patches[0], patches[1], patches[2], patches[3], patch.object(
        quota_service, "release_ai_conversation", side_effect=real_release
    ) as release, patch("api.agent.log_with_context") as log_spy:
        response = await agent_api.stream_request(
            _SYNTHETIC_REQUEST,
            body=agent_api.AgentRequest(project_id=str(project.id), message="写前两章"),
            session=db_session,
            current_user=user,
            accept_language=None,
            client_stop_contract="1",
            client_detach_contract="1",
            client_run_token_header=str(uuid4()),
            _rate_limit=0,
        )
        iterator = response.body_iterator
        await _read_until(iterator, "file_content_end", received)
        await iterator.aclose()  # 连接断开，模型调用仍在途
        assert response._relay.detached is True

        hang.set()
        await asyncio.wait_for(response._relay.task, timeout=20)
        await asyncio.gather(*agent_api._detached_refund_tasks)
        await asyncio.gather(*agent_api._round_outcome_tasks)

        billing = [
            call.kwargs
            for call in log_spy.call_args_list
            if len(call.args) >= 3 and call.args[2] == "Agent stream billing evaluated"
        ][-1]

        # 会话生成槽和账号名额都已释放：同一个会话的下一轮照常开始。
        follow_up = await _post(client, token, project, "再看一下第二章")

    assert detached_when_second_chapter_started == [True]
    release.assert_not_called()
    assert billing["billing_reason"] == "completed"
    assert billing["charged"] is True
    assert billing["client_disconnected"] is False
    assert billing["client_detached"] is True

    db_session.expire_all()
    chapters = {
        file.title: file.content or ""
        for file in db_session.exec(select(File).where(File.project_id == project.id)).all()
        if file.file_type == "draft"
    }
    assert chapters["第1章 雨夜"].rstrip("\n") == NEW_BODY
    assert chapters["第2章 灯塔"].rstrip("\n") == second_body

    rows = db_session.exec(select(ChatMessage).order_by(ChatMessage.created_at)).all()
    first_round = [row for row in rows if row.session_id][:2]
    assert [row.role for row in first_round] == ["user", "assistant"]
    assert first_round[0].content == "写前两章"
    assistant = first_round[1]
    assert "两章都写好了。" in (assistant.content or "")
    written = [call["result"].get("title") for call in json.loads(assistant.tool_calls) if call["name"] == "write_chapter"]
    assert written == ["第1章 雨夜", "第2章 灯塔"]
    metadata = json.loads(assistant.message_metadata)
    assert metadata["engine"] == "loop"
    assert metadata.get("stop_reason") != "client_disconnected"
    assert (metadata.get("stop_outcome") or {}).get("reason") != "client_disconnected"

    assert follow_up.status_code == 200, follow_up.text
    assert "event: done" in follow_up.text
