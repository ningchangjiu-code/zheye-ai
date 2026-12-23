"""Authenticated writing-workbench APIs backed by project files and activity facts."""

import io
import stat
import zipfile
from collections.abc import Iterable
from datetime import datetime
from pathlib import PurePosixPath
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Form, Query, Response, UploadFile
from fastapi import File as FastAPIFile
from pydantic import BaseModel, Field
from sqlmodel import Session, col, select

from agent.context import get_context_assembler
from config.datetime_utils import normalize_datetime_to_utc
from core.error_codes import ErrorCode
from core.error_handler import APIException
from core.project_access import verify_project_ownership
from database import get_session
from models import File, Project, User
from models.file_model import MAX_FILE_TITLE_LENGTH
from services.chat_attachment_parser import MAX_UPLOAD_BYTES, decode_text
from services.chat_attachments import preview_upload, remove_upload, save_upload
from services.core.auth_service import get_current_active_user
from services.features.file_version_service import get_file_version_service
from services.file_tree_rules import lock_project_for_files, resolve_new_file_order, validate_parent_assignment
from services.infra.file_search_service import FileSearchService, FileSearchUnavailableError
from services.resumable_uploads import CHUNK_SIZE, StartUpload, begin_upload, resolve_upload, store_part
from services.writing_stats_service import (
    MAX_DAILY_WRITING_GOAL,
    get_writing_stats,
    update_daily_goal,
)

router = APIRouter(prefix="/api/v1", tags=["writing-workbench"])

MAX_IMPORT_NODE_COUNT = 2_000
MAX_IMPORT_TEXT_BYTES = 50 * 1024 * 1024
MAX_IMPORT_PATH_CHARS = 2_048
IMPORT_FILE_TYPES = frozenset(
    {"document", "draft", "outline", "character", "lore", "snippet", "script"}
)
FileTypeLiteral = Literal[
    "document", "draft", "outline", "character", "lore", "snippet", "script", "folder"
]


class WritingStatsResponse(BaseModel):
    day: str
    word_count: int
    author_words: int
    ai_words: int
    words_per_minute: int
    daily_goal: int


class WritingGoalUpdate(BaseModel):
    daily_goal: int = Field(ge=0, le=MAX_DAILY_WRITING_GOAL)


class FileSearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=256)
    limit: int = Field(default=20, ge=1, le=50)


class FileSearchResult(BaseModel):
    id: str
    title: str
    file_type: str
    parent_id: str | None
    snippet: str


class FileSearchResponse(BaseModel):
    results: list[FileSearchResult]


class TrashFile(BaseModel):
    id: str
    title: str
    file_type: str
    parent_id: str | None
    deleted_at: datetime | None


class TrashResponse(BaseModel):
    files: list[TrashFile]


class ImportTreeEntry(BaseModel):
    path: str = Field(min_length=1, max_length=MAX_IMPORT_PATH_CHARS)
    content: str = ""
    file_type: FileTypeLiteral = "document"


class ImportTreeRequest(BaseModel):
    parent_id: str | None = None
    entries: list[ImportTreeEntry] = Field(min_length=1, max_length=MAX_IMPORT_NODE_COUNT)


class ImportedFile(BaseModel):
    id: str
    title: str
    file_type: str
    parent_id: str | None
    path: str


class ImportResponse(BaseModel):
    files: list[ImportedFile]


class ProjectContextItem(BaseModel):
    """A bounded, author-readable view of one item selected for AI context."""

    id: str
    title: str
    type: str
    content_snippet: str
    priority: str | None = None
    relevance: float | None = None
    relation: str | None = None


class ProjectContextResponse(BaseModel):
    """The context evidence the assistant can currently see for a project."""

    items: list[ProjectContextItem]
    refs: list[str]
    total_available: int
    returned: int
    token_estimate: int
    query: str | None = None
    focus_file_id: str | None = None


def _raise_import_error(detail: str) -> None:
    raise APIException(
        error_code=ErrorCode.VALIDATION_ERROR,
        status_code=400,
        detail=detail,
    )


def _relative_parts(raw_path: str) -> tuple[str, ...]:
    if (
        not raw_path
        or len(raw_path) > MAX_IMPORT_PATH_CHARS
        or "\\" in raw_path
        or "\0" in raw_path
    ):
        _raise_import_error("Import paths must be relative POSIX paths.")
    path = PurePosixPath(raw_path)
    if path.is_absolute() or not path.parts or any(part in {"", ".", ".."} for part in path.parts):
        _raise_import_error("Import paths must stay within the selected folder.")
    if path.parts[0].endswith(":"):
        _raise_import_error("Drive-qualified paths cannot be imported.")
    if any(len(part) > MAX_FILE_TITLE_LENGTH for part in path.parts):
        _raise_import_error(f"Folder and file names must be at most {MAX_FILE_TITLE_LENGTH} characters.")
    return path.parts


def _validate_import_entries(entries: Iterable[ImportTreeEntry]) -> list[tuple[tuple[str, ...], str, str]]:
    validated: list[tuple[tuple[str, ...], str, str]] = []
    seen_paths: set[tuple[str, ...]] = set()
    total_bytes = 0
    for entry in entries:
        parts = _relative_parts(entry.path)
        if parts in seen_paths:
            _raise_import_error(f"Duplicate import path: {entry.path}")
        seen_paths.add(parts)
        if entry.file_type not in IMPORT_FILE_TYPES and entry.file_type != "folder":
            _raise_import_error(f"Unsupported imported file type: {entry.file_type}")
        if entry.file_type != "folder":
            if "\x00" in entry.content:
                _raise_import_error(f"文本包含无法读取的空字符：{entry.path}")
            total_bytes += len(entry.content.encode("utf-8"))
            if total_bytes > MAX_IMPORT_TEXT_BYTES:
                _raise_import_error("The uncompressed import exceeds 50 MB.")
        validated.append((parts, entry.content, entry.file_type))
    return validated


def _directory_paths(
    entries: list[tuple[tuple[str, ...], str, str]],
) -> set[tuple[str, ...]]:
    directories: set[tuple[str, ...]] = set()
    for parts, _content, file_type in entries:
        parent_count = len(parts) if file_type == "folder" else len(parts) - 1
        directories.update(parts[:depth] for depth in range(1, parent_count + 1))
    return directories


def _same_parent_files(
    session: Session,
    *,
    project_id: str,
    parent_id: str | None,
    title: str,
) -> list[File]:
    query = select(File).where(
        File.project_id == project_id,
        File.title == title,
        File.is_deleted.is_(False),
    )
    query = query.where(File.parent_id.is_(None)) if parent_id is None else query.where(File.parent_id == parent_id)
    return list(session.exec(query).all())


def _create_imported_tree(
    session: Session,
    *,
    project_id: str,
    parent_id: str | None,
    entries: list[tuple[tuple[str, ...], str, str]],
) -> list[ImportedFile]:
    try:
        lock_project_for_files(session, project_id, exclusive=True)
        parent_id = validate_parent_assignment(session, project_id, parent_id, refresh_parent=True)
        directory_paths = _directory_paths(entries)
        folder_by_path: dict[tuple[str, ...], File] = {}
        imported: list[ImportedFile] = []

        for parts in sorted(directory_paths, key=lambda item: (len(item), item)):
            parent_path = parts[:-1]
            parent = folder_by_path.get(parent_path)
            actual_parent_id = parent.id if parent else parent_id
            title = parts[-1]
            existing = _same_parent_files(
                session,
                project_id=project_id,
                parent_id=actual_parent_id,
                title=title,
            )
            if existing:
                if len(existing) != 1 or existing[0].file_type != "folder":
                    raise ValueError(f"Import path conflicts with an existing file: {'/'.join(parts)}")
                folder = existing[0]
            else:
                order = resolve_new_file_order(
                    session,
                    project_id,
                    actual_parent_id,
                    title=title,
                    metadata=None,
                    requested_order=None,
                    file_type="folder",
                )
                folder = File(
                    project_id=project_id,
                    title=title,
                    file_type="folder",
                    parent_id=actual_parent_id,
                    order=order,
                )
                session.add(folder)
                session.flush()
                imported.append(
                    ImportedFile(
                        id=folder.id,
                        title=folder.title,
                        file_type=folder.file_type,
                        parent_id=folder.parent_id,
                        path="/".join(parts),
                    )
                )
            folder_by_path[parts] = folder

        for parts, content, file_type in entries:
            if file_type == "folder":
                continue
            parent = folder_by_path.get(parts[:-1])
            actual_parent_id = parent.id if parent else parent_id
            title = parts[-1]
            if _same_parent_files(
                session,
                project_id=project_id,
                parent_id=actual_parent_id,
                title=title,
            ):
                raise ValueError(f"Import path conflicts with an existing file: {'/'.join(parts)}")
            order = resolve_new_file_order(
                session,
                project_id,
                actual_parent_id,
                title=title,
                metadata=None,
                requested_order=None,
                file_type=file_type,
            )
            file = File(
                project_id=project_id,
                title=title,
                content=content,
                file_type=file_type,
                parent_id=actual_parent_id,
                order=order,
            )
            session.add(file)
            session.flush()
            get_file_version_service().create_initial_version(session, file)
            imported.append(
                ImportedFile(
                    id=file.id,
                    title=file.title,
                    file_type=file.file_type,
                    parent_id=file.parent_id,
                    path="/".join(parts),
                )
            )
        session.commit()
        return imported
    except Exception:
        session.rollback()
        raise


@router.post("/uploads")
def start_resumable_upload(
    request: StartUpload,
    current_user: User = Depends(get_current_active_user),
    session: Session = Depends(get_session),
):
    return begin_upload(session, current_user, request)


@router.post("/uploads/{upload_id}/{part}", status_code=204)
def upload_part(
    upload_id: str,
    part: int,
    file: UploadFile,
    sha256: Annotated[str, Form()],
    compressed: Annotated[bool, Form()] = False,
    current_user: User = Depends(get_current_active_user),
    session: Session = Depends(get_session),
) -> None:
    store_part(session, current_user.id, upload_id, part, sha256, file.file.read(CHUNK_SIZE + 1), compressed)


@router.post("/projects/{project_id}/chat-attachments")
def upload_chat_attachment(
    project_id: str,
    file: UploadFile,
    upload_id: Annotated[str | None, Form()] = None,
    current_user: User = Depends(get_current_active_user),
    session: Session = Depends(get_session),
):
    verify_project_ownership(project_id, current_user, session)
    if upload_id:
        file = resolve_upload(session, current_user.id, upload_id, file, "chat", project_id)
    return save_upload(
        session, user_id=current_user.id, project_id=project_id,
        filename=file.filename or "", payload=file.file.read(MAX_UPLOAD_BYTES + 1),
    )


@router.get("/projects/{project_id}/chat-attachments/{attachment_id}")
def preview_chat_attachment(
    project_id: str,
    attachment_id: str,
    content: bool = False,
    current_user: User = Depends(get_current_active_user),
    session: Session = Depends(get_session),
) -> Response:
    verify_project_ownership(project_id, current_user, session)
    data, media_type = preview_upload(
        session, user_id=current_user.id, project_id=project_id, attachment_id=attachment_id, content=content
    )
    return Response(data, media_type=media_type, headers={"Cache-Control": "private, no-store"})


@router.delete("/projects/{project_id}/chat-attachments/{upload_id}", status_code=204)
def delete_chat_attachment(
    project_id: str,
    upload_id: str,
    current_user: User = Depends(get_current_active_user),
    session: Session = Depends(get_session),
) -> None:
    verify_project_ownership(project_id, current_user, session)
    remove_upload(session, user_id=current_user.id, project_id=project_id, upload_id=upload_id)


@router.get(
    "/projects/{project_id}/writing-stats",
    response_model=WritingStatsResponse,
)
def read_writing_stats(
    project_id: str,
    current_user: User = Depends(get_current_active_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    verify_project_ownership(project_id, current_user, session)
    project = session.get(Project, project_id)
    if not project:
        raise APIException(error_code=ErrorCode.PROJECT_NOT_FOUND, status_code=404)
    return get_writing_stats(session, project)


@router.put(
    "/projects/{project_id}/writing-stats",
    response_model=WritingStatsResponse,
)
def write_daily_goal(
    project_id: str,
    request: WritingGoalUpdate,
    current_user: User = Depends(get_current_active_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    verify_project_ownership(project_id, current_user, session)
    project = session.get(Project, project_id)
    if not project:
        raise APIException(error_code=ErrorCode.PROJECT_NOT_FOUND, status_code=404)
    try:
        update_daily_goal(session, project, request.daily_goal)
    except ValueError as exc:
        raise APIException(
            error_code=ErrorCode.VALIDATION_ERROR,
            status_code=409,
            detail=str(exc),
        ) from exc
    return get_writing_stats(session, project)


@router.get(
    "/projects/{project_id}/writing-context",
    response_model=ProjectContextResponse,
)
def read_writing_context(
    project_id: str,
    file_id: str | None = Query(default=None, max_length=64),
    query: str | None = Query(default=None, max_length=256),
    limit: int = Query(default=12, ge=1, le=30),
    current_user: User = Depends(get_current_active_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Show the bounded context evidence selected by the same engine used by the Agent.

    This is deliberately an authenticated, read-only projection. It lets an author
    inspect what the next turn can draw on without exposing the assembled prompt or
    adding a second retrieval implementation that could drift from the Agent.
    """

    verify_project_ownership(project_id, current_user, session)
    assembler = get_context_assembler()
    context_data = assembler.assemble(
        session=session,
        project_id=project_id,
        user_id=current_user.id,
        query=query.strip() if query and query.strip() else None,
        focus_file_id=file_id,
        max_tokens=8_000,
    )

    items: list[dict[str, Any]] = []
    for raw_item in context_data.items[:limit]:
        # ContextAssembler returns validated ContextItem models. Keep this
        # projection tolerant of older/custom assemblers that may still return
        # plain dictionaries, while never serializing the full prompt.
        if hasattr(raw_item, "model_dump"):
            item = raw_item.model_dump()
        elif hasattr(raw_item, "to_dict"):
            item = raw_item.to_dict()
        elif isinstance(raw_item, dict):
            item = raw_item
        else:
            continue
        content = str(item.get("content") or "")
        metadata = item.get("metadata")
        if not isinstance(metadata, dict):
            metadata = {}
        items.append(
            {
                "id": str(item.get("id") or ""),
                "title": str(item.get("title") or "未命名资料"),
                "type": str(item.get("type") or "document"),
                "content_snippet": content[:800] + ("…" if len(content) > 800 else ""),
                "priority": str(item.get("priority")) if item.get("priority") else None,
                "relevance": item.get("relevance_score"),
                "relation": str(metadata.get("relation")) if metadata.get("relation") else None,
            }
        )

    return {
        "items": items,
        "refs": [str(ref) for ref in context_data.refs],
        "total_available": len(context_data.items),
        "returned": len(items),
        "token_estimate": context_data.token_estimate,
        "query": query.strip() if query and query.strip() else None,
        "focus_file_id": file_id,
    }


@router.get("/projects/{project_id}/trash", response_model=TrashResponse)
def get_project_trash(
    project_id: str,
    current_user: User = Depends(get_current_active_user),
    session: Session = Depends(get_session),
) -> dict[str, list[dict[str, Any]]]:
    verify_project_ownership(project_id, current_user, session)
    rows = session.exec(
        select(File)
        .where(File.project_id == project_id, File.is_deleted.is_(True))
        .order_by(col(File.deleted_at).desc(), col(File.order), col(File.title))
    ).all()
    deleted_by_id = {file.id: file for file in rows}
    roots: list[dict[str, Any]] = []
    for file in rows:
        parent = deleted_by_id.get(file.parent_id or "")
        same_deletion_batch = (
            parent is not None
            and parent.deleted_at is not None
            and file.deleted_at is not None
            and normalize_datetime_to_utc(parent.deleted_at)
            == normalize_datetime_to_utc(file.deleted_at)
        )
        if same_deletion_batch:
            continue
        roots.append(
            {
                "id": file.id,
                "title": file.title,
                "file_type": file.file_type,
                "parent_id": file.parent_id,
                "deleted_at": file.deleted_at,
            }
        )
    return {"files": roots}


@router.post(
    "/projects/{project_id}/files/search",
    response_model=FileSearchResponse,
)
def search_project_files(
    project_id: str,
    request: FileSearchRequest,
    current_user: User = Depends(get_current_active_user),
    session: Session = Depends(get_session),
) -> dict[str, list[dict[str, Any]]]:
    verify_project_ownership(project_id, current_user, session)
    try:
        results = FileSearchService().search(
            project_id=project_id,
            query=request.query,
            top_k=request.limit,
            include_content=False,
            session=session,
        )
    except FileSearchUnavailableError as exc:
        raise APIException(
            error_code=ErrorCode.SERVICE_UNAVAILABLE,
            status_code=503,
            detail="File search is busy. Try again shortly.",
        ) from exc
    result_ids = [result.entity_id for result in results]
    if not result_ids:
        return {"results": []}
    parents = dict(
        session.exec(
            select(File.id, File.parent_id).where(
                col(File.id).in_(result_ids),
                File.project_id == project_id,
                File.is_deleted.is_(False),
            )
        ).all()
    )
    return {
        "results": [
            {
                "id": result.entity_id,
                "title": result.title,
                "file_type": result.entity_type,
                "parent_id": parents.get(result.entity_id),
                "snippet": result.snippet or result.title,
            }
            for result in results
            if result.entity_id in parents
        ]
    }


@router.post(
    "/projects/{project_id}/files/import-tree",
    response_model=ImportResponse,
)
def import_project_tree(
    project_id: str,
    request: ImportTreeRequest,
    current_user: User = Depends(get_current_active_user),
    session: Session = Depends(get_session),
) -> dict[str, list[ImportedFile]]:
    verify_project_ownership(project_id, current_user, session)
    entries = _validate_import_entries(request.entries)
    try:
        imported = _create_imported_tree(
            session,
            project_id=project_id,
            parent_id=request.parent_id,
            entries=entries,
        )
    except ValueError as exc:
        raise APIException(
            error_code=ErrorCode.VALIDATION_ERROR,
            status_code=409,
            detail=str(exc),
        ) from exc
    return {"files": imported}


@router.post("/projects/{project_id}/files/import-bundle", response_model=ImportResponse)
def import_project_bundle(
    project_id: str,
    file: UploadFile,
    upload_id: Annotated[str, Form()],
    current_user: User = Depends(get_current_active_user),
    session: Session = Depends(get_session),
) -> dict[str, list[ImportedFile]]:
    verify_project_ownership(project_id, current_user, session)
    source = resolve_upload(session, current_user.id, upload_id, file, "tree", project_id)
    try:
        request = ImportTreeRequest.model_validate_json(source.file.read())
    except ValueError as exc:
        raise APIException(error_code=ErrorCode.VALIDATION_ERROR, status_code=422, detail="目录导入格式无效。") from exc
    return import_project_tree(project_id, request, current_user, session)


@router.post(
    "/projects/{project_id}/files/import-zip",
    response_model=ImportResponse,
)
def import_project_zip(
    project_id: str,
    file: UploadFile = FastAPIFile(...),
    upload_id: Annotated[str | None, Form()] = None,
    parent_id: str | None = Form(None),
    default_file_type: FileTypeLiteral = Form("document"),
    current_user: User = Depends(get_current_active_user),
    session: Session = Depends(get_session),
) -> dict[str, list[ImportedFile]]:
    verify_project_ownership(project_id, current_user, session)
    if default_file_type == "folder":
        _raise_import_error("ZIP files need a document file type.")
    if upload_id:
        file = resolve_upload(session, current_user.id, upload_id, file, "zip", project_id)
    archive_bytes = file.file.read(MAX_IMPORT_TEXT_BYTES + 1)
    if len(archive_bytes) > MAX_IMPORT_TEXT_BYTES:
        _raise_import_error("The ZIP archive exceeds 50 MB.")
    try:
        archive = zipfile.ZipFile(io.BytesIO(archive_bytes))
    except zipfile.BadZipFile as exc:
        raise APIException(
            error_code=ErrorCode.VALIDATION_ERROR,
            status_code=400,
            detail="The uploaded file is not a valid ZIP archive.",
        ) from exc

    entries: list[ImportTreeEntry] = []
    total_uncompressed = 0
    try:
        infos = archive.infolist()
        if len(infos) > MAX_IMPORT_NODE_COUNT:
            _raise_import_error(f"ZIP archives may contain at most {MAX_IMPORT_NODE_COUNT} entries.")
        for info in infos:
            if info.filename.startswith("__MACOSX/"):
                continue
            mode = (info.external_attr >> 16) & 0xFFFF
            if stat.S_ISLNK(mode):
                _raise_import_error("ZIP symbolic links cannot be imported.")
            parts = _relative_parts(info.filename.rstrip("/"))
            if any(part.startswith(".") for part in parts):
                continue
            if info.is_dir():
                entries.append(
                    ImportTreeEntry(path="/".join(parts), content="", file_type="folder")
                )
                continue
            total_uncompressed += info.file_size
            if total_uncompressed > MAX_IMPORT_TEXT_BYTES:
                _raise_import_error("The uncompressed ZIP archive exceeds 50 MB.")
            try:
                content = decode_text(archive.read(info))
            except ValueError as exc:
                raise APIException(
                    error_code=ErrorCode.FILE_ENCODING_UNSUPPORTED,
                    status_code=400,
                    detail=f"无法识别文本编码，请转换为 UTF-8 后重试： {info.filename}",
                ) from exc
            entries.append(
                ImportTreeEntry(
                    path="/".join(parts),
                    content=content,
                    file_type=default_file_type,
                )
            )
    finally:
        archive.close()
    if not entries:
        _raise_import_error("The ZIP archive contains no importable files or folders.")
    validated = _validate_import_entries(entries)
    try:
        imported = _create_imported_tree(
            session,
            project_id=project_id,
            parent_id=parent_id,
            entries=validated,
        )
    except ValueError as exc:
        raise APIException(
            error_code=ErrorCode.VALIDATION_ERROR,
            status_code=409,
            detail=str(exc),
        ) from exc
    return {"files": imported}
