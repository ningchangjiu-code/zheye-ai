"""Account selection must reach the same endpoint on every turn of an SSE stream."""

import asyncio

import pytest

from agent.core import llm_providers
from agent.runtime.adapters.chat_completions import ChatCompletionsStreamAdapter
from agent.runtime.types import ModelTurnInput
from agent.service import AgentService
from core.error_handler import APIException
from services.features.model_preference_service import resolve_selection


def test_custom_chat_does_not_inherit_deployment_options():
    provider = llm_providers.user_model_provider(
        provider="gateway", model="text-only", api_key="synthetic", base_url="https://models.example/v1",
        supports_tools=False,
    )
    turn = ModelTurnInput(system_prompt="system", items=[], reasoning_effort="high")
    kwargs = ChatCompletionsStreamAdapter().build_request_kwargs(turn, provider=provider)
    assert kwargs["model"] == "text-only"
    assert not {"reasoning_effort", "temperature", "top_p", "max_tokens", "tools"}.intersection(kwargs)


@pytest.mark.asyncio
async def test_model_snapshot_survives_priming_and_pump_without_leaking(monkeypatch):
    provider = llm_providers.user_model_provider(
        provider="gateway", model="gpt-5", api_key="synthetic", base_url="https://models.example/v1",
        supports_vision=True, reasoning_effort="medium",
    )

    async def inner(self, **kwargs):
        yield "primed"
        assert llm_providers.request_supports_vision()
        chosen, = llm_providers.configured_providers()
        turn = ModelTurnInput(system_prompt="s", items=[], reasoning_effort="high")
        wire = ChatCompletionsStreamAdapter().build_request_kwargs(turn, provider=chosen)
        assert wire["model"] == "gpt-5"
        assert wire["reasoning_effort"] == "medium"
        assert "max_completion_tokens" in wire
        yield "done"

    monkeypatch.setattr(AgentService, "_process_stream", inner)
    stream = AgentService().process_stream("project", "user", "message", None, selected_provider=provider)
    assert await anext(stream) == "primed"
    assert not llm_providers.request_provider_is_user_owned()

    async def pump():
        return [item async for item in stream]

    assert await asyncio.create_task(pump()) == ["done"]
    assert not llm_providers.request_provider_is_user_owned()


def test_explicit_selection_must_not_fall_back(monkeypatch):
    monkeypatch.setenv("DEEPSEEK_API_KEY", "deployment-only")
    with pytest.raises(APIException):
        resolve_selection(None, {"model_connection_id": "missing", "model": "other"})
    with pytest.raises(APIException):
        resolve_selection(None, {"model": "other"})


@pytest.mark.integration
async def test_real_stream_posts_only_to_selected_custom_model(client, db_session, writing_prompt_configs, monkeypatch):
    import base64
    import io
    import json
    from zipfile import ZIP_DEFLATED, ZipFile

    import httpx

    from tests._factories import make_chat_message, make_chat_session, make_file, make_project, make_user

    monkeypatch.setenv("MODEL_CREDENTIALS_ENCRYPTION_KEY", "k" * 40)
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)
    monkeypatch.delenv("MINIMAX_API_KEY", raising=False)
    requests = []

    async def handle(request):
        requests.append(request)
        common = {"id": "c1", "object": "chat.completion.chunk", "created": 1, "model": "gpt-5"}
        chunks = [
            {**common, "choices": [{"index": 0, "delta": {"role": "assistant", "content": "已读完人物设定。"}}]},
            {**common, "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]},
            {**common, "choices": [], "usage": {"prompt_tokens": 312, "completion_tokens": 5, "total_tokens": 317}},
        ]
        if len(requests) == 1:
            call = {
                "index": 0, "id": "read-ending", "type": "function",
                "function": {
                    "name": "read_files",
                    "arguments": json.dumps({"ids": [member_id], "tail_chars": 100}),
                },
            }
            chunks[:2] = [
                {**common, "choices": [{"index": 0, "delta": {"role": "assistant", "tool_calls": [call]}}]},
                {**common, "choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}]},
            ]
        raw = "".join("data: " + json.dumps(chunk) + "\n\n" for chunk in chunks) + "data: [DONE]\n\n"
        return httpx.Response(200, headers={"content-type": "text/event-stream"}, text=raw)

    monkeypatch.setattr(
        "services.features.model_transport.account_http_client",
        lambda _: httpx.AsyncClient(transport=httpx.MockTransport(handle)),
    )
    user = make_user(db_session, "modelwriter")
    project = make_project(db_session, user.id)
    source = make_project(db_session, user.id, name="异书")
    cited = make_file(db_session, source.id, content="外部引用白鸽")
    make_file(db_session, source.id, content="未授权黑鸦")
    selected_chat = make_chat_session(db_session, user.id, project.id, is_active=False)
    make_chat_message(db_session, selected_chat.id, content="此前讨论银桥")
    make_chat_message(db_session, selected_chat.id, content="无关历史蓝天")
    separate = make_chat_session(db_session, user.id, source.id)
    active = make_chat_session(db_session, user.id, project.id)
    login = await client.post("/api/auth/login", data={"username": user.username, "password": "password123"})
    headers = {"Authorization": "Bearer " + login.json()["access_token"]}
    url = "/api/auth/me/model-connection"
    first = {
        "provider": "first", "model": "GPT", "base_url": "https://one.example/v1", "api_key": "first-key",
        "available_models": ["gpt-5", "unknown-id"],
    }
    chosen = (await client.put(url, headers=headers, json=first)).json()["active_id"]
    second = {**first, "provider": "second", "available_models": [], "connection_id": "new", "base_url": "https://two.example/v1",
              "model": "custom", "api_key": "another-key"}
    assert (await client.put(url, headers=headers, json=second)).status_code == 200
    metadata = {"model_connection_id": chosen, "model_provider": "first", "model": "gpt-5", "reasoning_effort": "medium"}
    image = base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
    )
    upload = await client.post(
        f"/api/v1/projects/{project.id}/chat-attachments",
        files={"file": ("portrait.png", image, "image/png")}, headers=headers,
    )
    assert upload.status_code == 200, upload.text
    packed = io.BytesIO()
    with ZipFile(packed, "w", compression=ZIP_DEFLATED) as archive:
        for index in range(45):
            archive.writestr(f"人物/{index}.md", f"第{index}份人物资料" + "甲" * 23000 + f"原文结尾证据{index}")
    documents = await client.post(
        f"/api/v1/projects/{project.id}/chat-attachments",
        files={"file": ("设定.zip", packed.getvalue(), "application/zip")}, headers=headers,
    )
    assert documents.status_code == 200
    member_id = next(doc["id"] for doc in documents.json()["entries"] if doc["path"] == "人物/40.md")
    metadata["chat_attachment_ids"] = [upload.json()["id"], documents.json()["id"]]
    metadata.update({
        "cross_project_files": [{"project_id": source.id, "file_id": cited.id}],
        "history_session_ids": [selected_chat.id], "history_query": "银桥",
    })
    body = {"project_id": project.id, "session_id": active.id, "message": "请阅读人物设定。", "metadata": metadata}
    target = "/api/v1/agent/stream"
    mixed = {**body, "session_id": separate.id}
    assert (await client.post(target, headers=headers, json=mixed)).status_code == 404
    forbidden = {**body, "metadata": {**metadata, "history_session_ids": [separate.id]}}
    assert (await client.post(target, headers=headers, json=forbidden)).status_code == 404
    stale = {**body, "metadata": {**metadata, "model": "other"}}
    assert (await client.post(target, headers=headers, json=stale)).status_code == 422
    response = await client.post(target, headers=headers, json=body)
    assert response.status_code == 200 and "event: done" in response.text, response.text
    assert len(requests) == 2
    for request in requests:
        assert str(request.url) == "https://one.example/v1/chat/completions"
        assert request.headers["authorization"] == "Bearer first-key"
        assert json.loads(request.content)["model"] == "gpt-5"
        assert json.loads(request.content)["reasoning_effort"] == "medium"
    payload = json.loads(requests[0].content)
    assert "外部引用白鸽" in str(payload["messages"]) and "此前讨论银桥" in str(payload["messages"])
    assert "未授权黑鸦" not in str(payload["messages"]) and "无关历史蓝天" not in str(payload["messages"])
    assert member_id in str(payload["messages"]) and "设定.zip/人物/40.md" in str(payload["messages"])
    assert "原文结尾证据40" not in str(payload["messages"])
    second_turn = json.loads(requests[1].content)
    assert any(row["role"] == "tool" and "原文结尾证据40" in row["content"] for row in second_turn["messages"])
    assert "read_files" in response.text
    assert payload["tools"] and payload["stream"]
    assert "请阅读人物设定。" in str(payload["messages"])
    assert "data:image/png;base64," in str(payload["messages"])
    assert "first-key" not in response.text
    assert "已读完人物设定。" in response.text
    assert "served_model" in response.text and "312" in response.text
    history = (await client.get(f"/api/v1/chat/session/{project.id}/recent", headers=headers)).json()
    source = next(row for row in history if row["role"] == "user")
    refs = json.loads(source["metadata"])["references"]
    assert refs["chat_upload_names"][documents.json()["id"]] == "设定.zip"
    assert "first-key" not in source["metadata"]
    follow_up = {**body, "message": "再看一次", "metadata": {
        key: value for key, value in metadata.items()
        if key not in ("cross_project_files", "history_session_ids", "history_query", "chat_attachment_ids")
    }}
    follow_up_response = await client.post(target, headers=headers, json=follow_up)
    assert "event: done" in follow_up_response.text, follow_up_response.text
    follow_up_prompt = str(json.loads(requests[-1].content)["messages"])
    assert "再看一次" in follow_up_prompt and "请阅读人物设定。" in follow_up_prompt
    assert "外部引用白鸽" not in follow_up_prompt and "此前讨论银桥" not in follow_up_prompt
