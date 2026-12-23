"""Exercise a real interrupted GBK upload and its one-time handoff across endpoints."""

import gzip
import hashlib
import io
import json
from zipfile import ZipFile

import pytest

from models import File
from tests._factories import make_project, make_user


async def login(client, user):
    response = await client.post("/api/auth/login", data={"username": user.username, "password": "password123"})
    return {"Authorization": "Bearer " + response.json()["access_token"]}


@pytest.mark.integration
@pytest.mark.parametrize("kind", ["draft", "chat", "snippet"])
async def test_resume_large_chinese_novel(client, db_session, kind):
    owner = make_user(db_session, "readerowner")
    other = make_user(db_session, "readerother")
    project = make_project(db_session, owner.id)
    other_project = make_project(db_session, owner.id)
    headers = await login(client, owner)
    foreign = await login(client, other)
    text = "第一章 明信片\n" + ("铜铃在风里响过六次。\n" * 49000) + "书末标记"
    raw = text.encode("gb18030")
    root = "/api/v1/uploads"
    body = {
        "filename": "明日来信.txt",
        "size": len(raw),
        "sha256": hashlib.sha256(raw).hexdigest(),
        "scope": f"{kind}:{project.id}:" + "2" * 64,
    }
    init = await client.post(root, json=body, headers=headers)
    assert init.status_code == 200, init.text
    upload = init.json()
    uid, size = upload["id"], upload["chunk_size"]
    assert upload["received"] == []

    async def send(index, *, auth=headers, corrupt=False):
        piece = raw[index * size:(index + 1) * size]
        return await client.post(
            f"{root}/{uid}/{index}", headers=auth, files={"file": ("part", gzip.compress(piece) if index == 1 else piece)},
            data={"compressed": index == 1, "sha256": "f" * 64 if corrupt else hashlib.sha256(piece).hexdigest()},
        )

    assert (await send(1, auth=foreign)).status_code == 404
    assert (await send(1, corrupt=True)).status_code == 422
    assert (await send(1)).is_success
    assert (await send(1)).is_success
    resumed = (await client.post(root, json=body, headers=headers)).json()
    assert resumed["id"] == uid and resumed["received"] == [1]
    path, field = {
        "draft": ("files/upload-drafts?include_content=false", "files"),
        "snippet": ("files/upload", "file"),
        "chat": ("chat-attachments", "file"),
    }[kind]

    async def finish(pid):
        return await client.post(
            f"/api/v1/projects/{pid}/{path}", headers=headers,
            files={field: (body["filename"], b"")}, data={"upload_id": uid},
        )

    assert (await finish(project.id)).status_code == 409
    assert (await finish(other_project.id)).status_code == 404
    for i in range((len(raw) + size - 1) // size):
        if i != 1:
            assert (await send(i)).is_success
    response = await finish(project.id)
    assert response.status_code == 200, response.text[:500]
    data = response.json()
    if kind == "chat":
        entry = data["entries"][0]
        assert entry["chars"] == len(text)
        source = await client.get(
            f"/api/v1/projects/{project.id}/chat-attachments/{entry['id']}?content=true", headers=headers
        )
        assert source.text == text
    elif kind == "draft":
        assert data["total"] == 1
        assert db_session.get(File, data["files"][0]["id"]).content.endswith("书末标记")
    else:
        assert "铜铃" in db_session.get(File, data["id"]).content
    assert (await finish(project.id)).status_code == 404


@pytest.mark.integration
@pytest.mark.parametrize("kind", ["tree", "zip"])
async def test_resume_folder_with_chinese_text(client, db_session, kind):
    owner = make_user(db_session, "folderreader")
    project = make_project(db_session, owner.id)
    headers = await login(client, owner)
    text = "归来的铜铃，已经修好。\n" * 53_000
    path = "角色/林岚.txt"
    if kind == "tree":
        data = json.dumps({"entries": [{"path": path, "content": text}]}, ensure_ascii=False).encode()
        filename = "tree.json"
        endpoint = "import-bundle"
    else:
        buffer = io.BytesIO()
        with ZipFile(buffer, "w") as archive:
            archive.writestr(path, text.encode("gb18030"))
        data = buffer.getvalue()
        filename = "资料.zip"
        endpoint = "import-zip"
    root = "/api/v1/uploads"
    manifest = {
        "filename": filename, "size": len(data), "sha256": hashlib.sha256(data).hexdigest(),
        "scope": f"{kind}:{project.id}:" + "a" * 64,
    }
    receipt = (await client.post(root, headers=headers, json=manifest)).json()
    uid = receipt["id"]
    size = receipt["chunk_size"]
    for part, offset in enumerate(range(0, len(data), size)):
        piece = data[offset:offset + size]
        sent = await client.post(
            f"{root}/{uid}/{part}", headers=headers, files={"file": ("part", piece)},
            data={"sha256": hashlib.sha256(piece).hexdigest()},
        )
        assert sent.status_code == 204
    result = await client.post(
        f"/api/v1/projects/{project.id}/files/{endpoint}", headers=headers,
        files={"file": (filename, b"")}, data={"upload_id": uid},
    )
    assert result.status_code == 200, result.text[:500]
    folder, file = result.json()["files"]
    assert file["parent_id"] == folder["id"]
    assert db_session.get(File, file["id"]).content == text
