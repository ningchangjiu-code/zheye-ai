"""Stage ordered or out-of-order parts and hand them to existing authenticated import paths."""

import hashlib
import io
import zlib
from datetime import datetime, timedelta

from pydantic import BaseModel, Field
from sqlalchemy import delete, func
from sqlmodel import Session, select
from starlette.datastructures import UploadFile

from core.error_codes import ErrorCode
from core.error_handler import APIException
from core.project_access import verify_project_ownership
from models import ResumableUpload, UploadChunk, User

CHUNK_SIZE = 512 * 1024
MAX_STAGED_BYTES = 160 * 1024 * 1024
LIFETIME = timedelta(hours=24)


class StartUpload(BaseModel):
    filename: str = Field(min_length=1, max_length=255)
    scope: str = Field(pattern=r"^(chat|draft|snippet|tree|zip|materials):[a-zA-Z0-9_-]{0,64}:[0-9a-f]{64}$")
    size: int = Field(ge=1, le=64 * 1024 * 1024)
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")


def _error(detail: str, status: int = 422) -> APIException:
    return APIException(ErrorCode.VALIDATION_ERROR, status_code=status, detail=detail)


def begin_upload(session: Session, user: User, request: StartUpload) -> dict:
    kind, project, _scope = request.scope.split(":")
    if any(char in request.filename for char in ("\x00", "/", "\\")):
        raise _error("文件名无效。")
    if kind != "materials":
        verify_project_ownership(project, user, session)
    elif project:
        raise _error("拆书上传不接受作品编号。")
    max_mb = {"tree": 64, "zip": 50}.get(kind, 20)
    if request.size > max_mb * 1024 * 1024:
        raise _error(f"文件超过 {max_mb} MB，请拆分后导入。")
    now = datetime.utcnow()
    # Serialize only allocation, not network transfers, to bound per-account staging.
    session.exec(select(User.id).where(User.id == user.id).with_for_update()).one()
    session.execute(delete(ResumableUpload).where(ResumableUpload.touched_at < now - LIFETIME))
    row = session.exec(select(ResumableUpload).where(
        ResumableUpload.user_id == user.id, ResumableUpload.scope == request.scope,
        ResumableUpload.filename == request.filename, ResumableUpload.size == request.size,
        ResumableUpload.sha256 == request.sha256,
    ).with_for_update()).first()
    if not row:
        count, total = session.exec(select(func.count(ResumableUpload.id), func.sum(ResumableUpload.size))
                                   .where(ResumableUpload.user_id == user.id)).one()
        if count >= 100 or (total or 0) + request.size > MAX_STAGED_BYTES:
            raise _error("待续传文件过多，请先完成之前的上传。断点保留 24 小时。", 409)
        row = ResumableUpload(user_id=user.id, project_id=project or None, **request.model_dump())
    row.touched_at = now
    session.add(row)
    received = session.exec(select(UploadChunk.part).where(
        UploadChunk.upload_id == row.id
    ).order_by(UploadChunk.part)).all()
    result = {"id": row.id, "chunk_size": CHUNK_SIZE, "received": received}
    session.commit()
    return result


def _lock_upload(session: Session, user_id: str, upload_id: str) -> ResumableUpload:
    row = session.exec(select(ResumableUpload).where(
        ResumableUpload.id == upload_id, ResumableUpload.user_id == user_id,
        ResumableUpload.touched_at >= datetime.utcnow() - LIFETIME,
    ).with_for_update()).first()
    if row is None:
        raise _error("断点已过期或文件已处理，请重新选择文件。", 404)
    return row


def store_part(
    session: Session, user_id: str, upload_id: str, part: int, sha256: str, payload: bytes, compressed: bool,
) -> None:
    row = _lock_upload(session, user_id, upload_id)
    expected = min(CHUNK_SIZE, row.size - part * CHUNK_SIZE)
    if compressed:
        inflater = zlib.decompressobj(16 + zlib.MAX_WBITS)
        try:
            payload = inflater.decompress(payload, CHUNK_SIZE + 1)
        except zlib.error as exc:
            raise _error("无法解压分片，请重试。") from exc
        if not inflater.eof or inflater.unused_data:
            raise _error("压缩分片不完整，请重试。")
    if part < 0 or expected <= 0 or len(payload) != expected or hashlib.sha256(payload).hexdigest() != sha256:
        raise _error("上传分片不完整，请重试。")
    saved = session.get(UploadChunk, (row.id, part))
    if saved and saved.payload != payload:
        raise _error("分片内容已变更，请重新选择原文件。", 409)
    if not saved:
        session.add(UploadChunk(upload_id=row.id, part=part, payload=payload))
    row.touched_at = datetime.utcnow()
    session.commit()


def resolve_upload(
    session: Session, user_id: str, upload_id: str, file: UploadFile,
    kind: str = "materials", project_id: str | None = None,
) -> UploadFile:
    """Consume a complete, verified upload in the importing transaction; rollback keeps all parts."""
    row = _lock_upload(session, user_id, upload_id)
    if row.project_id != project_id or row.scope.split(":", 1)[0] != kind or row.filename != file.filename:
        raise _error("上传文件与目标不匹配。", 404)
    data = io.BytesIO()
    digest = hashlib.sha256()
    chunks = session.exec(select(UploadChunk.part, UploadChunk.payload).where(
        UploadChunk.upload_id == row.id
    ).order_by(UploadChunk.part).execution_options(yield_per=4))
    for index, (part, payload) in enumerate(chunks):
        if index != part:
            raise _error("仍有未收到的分片，请续传。", 409)
        digest.update(payload)
        data.write(payload)
    if data.tell() != row.size:
        raise _error("仍有未收到的分片，请续传。", 409)
    if digest.hexdigest() != row.sha256:
        session.delete(row)
        session.commit()
        raise _error("文件校验失败，请重新选择文件。")
    data.seek(0)
    session.delete(row)
    return UploadFile(data, size=row.size, filename=row.filename, headers=file.headers)
