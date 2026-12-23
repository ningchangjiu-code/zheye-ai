import json
from datetime import timedelta

from sqlmodel import select

from config.datetime_utils import utcnow
from models import ChatMessage, ChatMessageArchive, ChatSession
from tests._factories import make_chat_session, make_user_project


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
