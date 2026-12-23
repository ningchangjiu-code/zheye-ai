import json
from datetime import timedelta

import pytest
from sqlmodel import select

from config.datetime_utils import utcnow
from core.error_handler import APIException
from models import ChatMessage, ChatMessageArchive, ChatSession
from tests._factories import make_chat_session, make_file, make_project, make_user_project


async def test_search_rename_and_branch_across_archives(client, db_session):
    user, headers, project = make_user_project(db_session)
    other, _, other_project = make_user_project(db_session)
    source = make_chat_session(db_session, user.id, project.id, title="夜谈", is_active=True)
    foreign = make_chat_session(db_session, other.id, other_project.id, title="隐私", is_active=True)
    base = utcnow() - timedelta(days=10)
    references = {"chat_attachment_ids": ["pack"], "selected_text": "原始选段"}
    old = ChatMessageArchive(session_id=source.id, content="100% 月光", role="user", created_at=base)
    answer = ChatMessageArchive(
        session_id=source.id, content="已查阅", role="assistant", created_at=base + timedelta(seconds=1),
        message_metadata='{"feedback":{"vote":"up"}}', tool_calls='[{"name":"edit_file"}]',
    )
    question = ChatMessage(
        session_id=source.id, role="user", content="灯塔", created_at=base + timedelta(days=8),
        message_metadata=json.dumps({"references": references}),
    )
    latest = ChatMessage(session_id=source.id, content="新答案", role="assistant")
    db_session.add_all([old, answer, question, latest])
    db_session.commit()
    root = f"/api/v1/chat/session/{project.id}"
    path = f"{root}/history/{source.id}"
    for needle, expected in (("100%", [source.id]), ("灯塔", [source.id]), ("100_", []), ("隐私", [])):
        response = await client.get(f"{root}/list", params={"q": needle}, headers=headers)
        assert [s["id"] for s in response.json()["sessions"]] == expected
    bad = await client.patch(f"{root}/history/{foreign.id}", json={"title": "改名"}, headers=headers)
    assert bad.status_code == 404
    assert (await client.patch(path, json={"title": "  "}, headers=headers)).status_code == 422
    assert (await client.patch(path, json={"title": "  新标题 "}, headers=headers)).json()["title"] == "新标题"
    payload = {"message_id": latest.id, "mode": "retry", "title": "分支"}
    result = await client.post(f"{path}/branch", json=payload, headers=headers)
    assert result.status_code == 200, result.text
    data = result.json()
    assert data["session"]["kind"] == "branch"
    assert data["session"]["parent_session_id"] == source.id
    assert data["session"]["fork_message_id"] == latest.id
    assert data["question"] == "灯塔" and data["references"] == references
    assert data["session"]["message_count"] == 2
    copied = (await client.get(f"{root}/recent", headers=headers)).json()
    assert [m["content"] for m in copied] == ["100% 月光", "已查阅"]
    assert all(not m["tool_calls"] and not m["metadata"] for m in copied)
    assert len((await client.get(f"{path}/recent", headers=headers)).json()) == 4
    bad = await client.post(f"{path}/branch", json={**payload, "message_id": copied[0]["id"]}, headers=headers)
    assert bad.status_code == 404
    fork = await client.post(f"{path}/branch", json={**payload, "mode": "through", "message_id": answer.id}, headers=headers)
    assert fork.json()["session"]["message_count"] == 2
    assert len(db_session.exec(select(ChatSession).where(ChatSession.project_id == project.id)).all()) == 3
    first = await client.post(f"{path}/branch", json={**payload, "mode": "through", "message_id": old.id}, headers=headers)
    assert first.json()["session"]["message_count"] == 1
    assert [m["content"] for m in (await client.get(f"{root}/recent", headers=headers)).json()] == ["100% 月光"]


def test_only_reusable_references_are_saved():
    from services.chat_session_service import replay_references

    references = replay_references({
        "chat_attachment_ids": ["pack"], "api_key": "ignore", "model": "old", "ui_action": "natural_polish",
        "text_quotes": [{"text": "片段", "fileId": "draft", "extra": "ignore"}],
    }, selected_text="选区", skill_ids=["my-skill"])
    assert references == {
        "chat_attachment_ids": ["pack"], "selected_text": "选区", "selected_skill_ids": ["my-skill"],
        "text_quotes": [{"text": "片段", "fileId": "draft"}],
    }


def test_history_replays_quoted_passages_separately_from_author_instructions(db_session):
    from agent.loop.history import load_loop_history

    user, _, project = make_user_project(db_session)
    chat = make_chat_session(db_session, user.id, project.id, title="选段", is_active=True)
    refs = {
        "selected_text": "塔楼\n" + "月" * 10_000,
        "text_quotes": [{"fileTitle": "第二章", "text": "守夜人离开了。"}],
        "attached_file_ids": ["source-id"],
    }
    db_session.add(ChatMessage(
        session_id=chat.id, role="user", content="检查这两处",
        message_metadata=json.dumps({"references": refs}),
    ))
    db_session.commit()
    history = load_loop_history(db_session, project_id=project.id, user_id=user.id, chat_session_id=chat.id)
    assert history.author_messages == ["检查这两处"]
    content = history.items[-1]["content"]
    assert "塔楼" in content and "守夜人离开了。" in content and "source-id" in content
    assert "historical_references" in content and len(content) < 5000


async def test_pin_archive_trash_restore_and_home_are_scoped(client, db_session):
    from agent.core.message_manager import MessageManager

    user, headers, book = make_user_project(db_session)
    book_two = make_project(db_session, user.id)
    other, _, other_book = make_user_project(db_session)
    make_chat_session(db_session, other.id, other_book.id, message_count=3)
    second = make_chat_session(db_session, user.id, book_two.id, message_count=2)
    root = f"/api/v1/chat/session/{book.id}"
    first = (await client.post(f"{root}/new", headers=headers)).json()
    manager = MessageManager(project_id=book.id, user_id=user.id)
    manager._save_messages_with_session(db_session, first["id"], " 海风  \n 归途", "记下了")
    path = f"{root}/history/{first['id']}"
    assert (await client.get(path, headers=headers)).json()["title"] == "海风 归途"
    pinned = await client.patch(path, headers=headers, json={"pinned": True})
    assert pinned.json()["pinned"] is True
    new = (await client.post(f"{root}/new?title=自定义", headers=headers)).json()
    manager._save_messages_with_session(db_session, new["id"], "保留原题", "好")
    listing = (await client.get(f"{root}/list", headers=headers)).json()
    assert [row["title"] for row in listing["sessions"]] == ["海风 归途", "自定义"]
    home = (await client.get("/api/v1/chat/recent", headers=headers)).json()
    assert {s["id"] for s in home["sessions"]} == {first["id"], second.id, new["id"]}
    await client.patch(path, headers=headers, json={"archived": True})
    archived = (await client.get(f"{root}/list?view=archived", headers=headers)).json()
    assert [s["id"] for s in archived["sessions"]] == [first["id"]]
    await client.patch(path, headers=headers, json={"deleted": True})
    assert (await client.get(f"{path}/recent", headers=headers)).status_code == 404
    assert (await client.get(path, headers=headers)).status_code == 404
    trashed = (await client.get(f"{root}/list?view=deleted", headers=headers)).json()
    assert [s["id"] for s in trashed["sessions"]] == [first["id"]]
    assert (await client.get(f"{root}/list?q=海风&view=all", headers=headers)).json()["sessions"] == []
    await client.patch(path, headers=headers, json={"deleted": False, "archived": False})
    assert len((await client.get(f"{path}/recent", headers=headers)).json()) == 2
    invalid = await client.post(f"{root}/new?temporary=true&parent_session_id={second.id}", headers=headers)
    assert invalid.status_code == 404
    temp = (await client.post(f"{root}/new?temporary=true&parent_session_id={first['id']}", headers=headers)).json()
    assert temp["kind"] == "temporary" and temp["parent_session_id"] == first["id"]
    assert temp["message_count"] == 0
    kept = await client.patch(f"{root}/history/{temp['id']}", headers=headers, json={"kind": "normal"})
    assert kept.json()["kind"] == "normal"


def test_context_only_includes_explicit_owned_sources(db_session):
    from agent.loop.turn_context import build_loop_turn_context

    user, _, book = make_user_project(db_session)
    book_two = make_project(db_session, user.id, name="雨季")
    other, _, other_book = make_user_project(db_session)
    file = make_file(db_session, book_two.id, content="黄鹂", file_metadata='{"folio_status":"discarded"}')
    foreign = make_file(db_session, other_book.id, content="别人的秘密")
    history = make_chat_session(db_session, user.id, book.id, is_active=False, kind="temporary")
    other_thread = make_chat_session(db_session, user.id, book_two.id)
    active = make_chat_session(db_session, user.id, book.id)
    db_session.add_all([
        ChatMessageArchive(session_id=history.id, role="user", content="海" * 10_000 + "灯塔100%信号"),
        ChatMessage(session_id=history.id, role="assistant", content="灯塔1000无关"),
    ])
    db_session.commit()

    def context(**metadata):
        return build_loop_turn_context(
            db_session, project_id=book.id, user_id=user.id, chat_session_id=active.id, metadata=metadata, language="zh",
        )

    blank = context()
    assert "黄鹂" not in blank.text and "100%信号" not in blank.text
    scoped = context(
        cross_project_files=[{"project_id": book_two.id, "file_id": file.id}],
        history_session_ids=[history.id], history_query="灯塔100%",
    )
    assert all(key in scoped.text for key in ("雨季", "黄鹂", "discarded", "temporary", "100%信号"))
    assert file.id not in scoped.read_snapshots and "1000无关" not in scoped.text
    assert len(scoped.text) < len(blank.text) + 5000
    for metadata in (
        {"cross_project_files": [{"project_id": other_book.id, "file_id": foreign.id}]},
        {"cross_project_files": [{"project_id": book_two.id, "file_id": foreign.id}]},
        {"history_session_ids": [other_thread.id]},
        {"history_session_ids": [active.id]},
        {"history_session_ids": "any"},
    ):
        with pytest.raises(APIException):
            context(**metadata)
    history.deleted = True
    db_session.commit()
    with pytest.raises(APIException):
        context(history_session_ids=[history.id])
