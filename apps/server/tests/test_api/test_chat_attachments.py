"""Exercise multipart upload, bounded context, cross-turn tool reads and native image wire."""

import base64
import io
import json
from zipfile import ZipFile

import pytest
from sqlmodel import select

from agent.loop.turn_context import build_loop_turn_context
from agent.runtime.runner import build_run_input
from agent.runtime.wire import ItemWireConverter
from agent.tools.mcp_tools import _read_files_sync, _search_files_sync
from agent.tools.tool_context import AgentRequestContext
from core.error_handler import APIException
from models import ChatMessage, ChatSession, File
from services.chat_attachments import parse_upload, validate_attachment_request
from tests._factories import make_project, make_user


def archive(entries: dict[str, str]) -> bytes:
    out = io.BytesIO()
    with ZipFile(out, "w") as container:
        for path, body in entries.items():
            container.writestr(path, body)
    return out.getvalue()


def test_unsafe_or_incomplete_archive_is_rejected():
    for path in ("../escape.md", "/absolute.txt", "C:/drive.md"):
        with pytest.raises(ValueError):
            parse_upload("bad.zip", archive({path: "unsafe"}))
    with pytest.raises(ValueError):
        parse_upload("bad.zip", archive({"a/b.txt": "data"}).replace(b"a/b.txt", b"a\\b.txt"))
    with pytest.raises(ValueError):
        parse_upload("bad.zip", b"not a valid zip")
    with pytest.raises(ValueError):
        parse_upload("bad.png", b"renamed content")


def test_docx_and_gbk():
    docx = archive({"word/document.xml": (
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        "<w:body><w:p><w:r><w:t>人物小传</w:t></w:r></w:p></w:body></w:document>"
    )})
    assert parse_upload("设定.docx", docx)[0][0].content == "人物小传"
    assert parse_upload("设定.txt", "旧稿".encode("gbk"))[0][0].content == "旧稿"


def test_pdf_page_text_and_empty_scan():
    from pypdf import PdfWriter
    from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

    writer = PdfWriter()
    page = writer.add_blank_page(300, 300)
    blank = io.BytesIO()
    writer.write(blank)
    with pytest.raises(ValueError, match="OCR"):
        parse_upload("scan.pdf", blank.getvalue())
    font = DictionaryObject({
        NameObject("/Type"): NameObject("/Font"), NameObject("/Subtype"): NameObject("/Type1"),
        NameObject("/BaseFont"): NameObject("/Helvetica"),
    })
    page[NameObject("/Resources")] = DictionaryObject({
        NameObject("/Font"): DictionaryObject({NameObject("/F1"): font}),
    })
    stream = DecodedStreamObject()
    stream.set_data(b"BT /F1 12 Tf 20 200 Td (Lighthouse keeper) Tj ET")
    page[NameObject("/Contents")] = writer._add_object(stream)
    text_pdf = io.BytesIO()
    writer.write(text_pdf)
    assert "Lighthouse keeper" in parse_upload("novel.pdf", text_pdf.getvalue())[0][0].content


@pytest.mark.integration
async def test_archive_turn_and_followup(client, db_session):
    user = make_user(db_session, "attachmentuser")
    project = make_project(db_session, user.id)
    chat = ChatSession(user_id=user.id, project_id=project.id)
    db_session.add(chat)
    db_session.commit()
    login = await client.post("/api/auth/login", data={"username": user.username, "password": "password123"})
    headers = {"Authorization": "Bearer " + login.json()["access_token"]}
    path = f"/api/v1/projects/{project.id}/chat-attachments"
    files = {f"角色/{i}.md": f"姓名{i}，" + "甲" * 3000 + "末尾证据" for i in range(45)}
    upload = await client.post(path, files={"file": ("设定.zip", archive(files))}, headers=headers)
    assert upload.status_code == 200, upload.text
    parsed = upload.json()
    assert len(parsed["entries"]) == 45
    assert not db_session.exec(select(File).where(File.project_id == project.id)).all()
    metadata = {"chat_attachment_ids": [parsed["id"]]}
    scope = {"user_id": user.id, "project_id": project.id}
    with pytest.raises(APIException):
        validate_attachment_request(
            db_session, project_id="other", user_id=user.id, metadata=metadata, supports_vision=True
        )
    validate_attachment_request(db_session, **scope, metadata=metadata, supports_vision=False)
    turn = build_loop_turn_context(db_session, **scope, metadata=metadata, language="zh", chat_session_id=chat.id)
    assert "角色/40.md" in turn.text
    assert "姓名0" in turn.text
    assert turn.chat_upload_names == {parsed["id"]: "设定.zip"}
    assert len(turn.text) < 40000
    db_session.add(ChatMessage(
        session_id=chat.id, role="user", content="谁是主角？",
        message_metadata=json.dumps({"references": metadata}),
    ))
    db_session.commit()
    followup = build_loop_turn_context(db_session, **scope, metadata={}, language="zh", chat_session_id=chat.id)
    assert "角色/40.md" in followup.text and "末尾证据" not in followup.text
    context = AgentRequestContext(session=db_session, **scope, chat_attachment_ids=followup.chat_attachment_ids)
    member = next(item for item in parsed["entries"] if item["path"].endswith("40.md"))
    index = (await client.get(f"{path}/{parsed['id']}", headers=headers)).json()
    assert len(index["entries"]) == 45 and index["filename"] == "设定.zip"
    source = await client.get(f"{path}/{member['id']}?content=true", headers=headers)
    assert source.text == files[member["path"]]
    assert source.headers["cache-control"] == "private, no-store"
    other = make_project(db_session, user.id)
    assert (await client.get(
        f"/api/v1/projects/{other.id}/chat-attachments/{member['id']}?content=true", headers=headers
    )).status_code == 404
    result = _read_files_sync({"ids": [member["id"]]}, context)
    assert "姓名40" in str(result) and "末尾证据" in str(result)
    assert "角色/40.md" in str(_search_files_sync({"query": "姓名40"}, context))
    assert "姓名40" not in str(_read_files_sync({"ids": [member["id"]]}, AgentRequestContext(session=db_session, **scope)))


@pytest.mark.integration
async def test_image_wire_and_vision_rejection(client, db_session):
    user = make_user(db_session, "visionuser")
    project = make_project(db_session, user.id)
    login = await client.post("/api/auth/login", data={"username": user.username, "password": "password123"})
    headers = {"Authorization": "Bearer " + login.json()["access_token"]}
    png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X7YkAAAAASUVORK5CYII="
    path = f"/api/v1/projects/{project.id}/chat-attachments"
    upload = await client.post(path, files={"file": ("截图.png", base64.b64decode(png))}, headers=headers)
    assert upload.status_code == 200, upload.text
    metadata = {"chat_attachment_ids": [upload.json()["id"]]}
    scope = {"user_id": user.id, "project_id": project.id}
    with pytest.raises(APIException, match="视觉"):
        validate_attachment_request(db_session, **scope, metadata=metadata, supports_vision=False)
    validate_attachment_request(db_session, **scope, metadata=metadata, supports_vision=True)
    turn = build_loop_turn_context(db_session, **scope, metadata=metadata, language="zh")
    run = build_run_input([], user_message="请描述", images=turn.chat_images)
    messages = ItemWireConverter.to_chat_messages(None, run)
    assert messages[0]["content"][-1]["image_url"]["url"] == "data:image/png;base64," + png
    assert png not in str(turn.items)
    item_id = upload.json()["entries"][0]["id"]
    image = await client.get(f"{path}/{item_id}?content=true", headers=headers)
    assert image.content == base64.b64decode(png) and image.headers["content-type"] == "image/png"
