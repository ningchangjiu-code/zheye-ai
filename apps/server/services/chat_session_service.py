"""Coordinate active-chat ownership on the caller's existing transaction."""

import json
from datetime import timedelta
from typing import Any

from sqlalchemy import text
from sqlmodel import Session, select

from core.error_codes import ErrorCode
from core.error_handler import APIException
from models import ChatMessage, ChatSession


def replay_references(
    metadata: dict[str, Any] | None, *, selected_text: str | None = None, skill_ids: list[str] | None = None
) -> dict[str, Any]:
    """Remember source references, never execution flags, routing or credentials."""
    source = metadata or {}
    result: dict[str, Any] = {}
    for key in ("current_file_id", "current_file_title", "current_file_type"):
        if isinstance(source.get(key), str) and source[key]:
            result[key] = source[key]
    for key in ("chat_attachment_ids", "attached_file_ids"):
        values = source.get(key)
        if isinstance(values, list) and values:
            result[key] = [v for v in values if isinstance(v, str)]
    for key, fields in (
        ("text_quotes", ("fileId", "fileTitle", "text")),
        ("attached_library_materials", ("novel_id", "entity_type", "entity_id")),
    ):
        items = source.get(key)
        if isinstance(items, list) and items:
            result[key] = [
                {k: item[k] for k in fields if isinstance(item.get(k), (str, int))}
                for item in items if isinstance(item, dict)
            ]
    if selected_text:
        result["selected_text"] = selected_text
    if skill_ids:
        result["selected_skill_ids"] = skill_ids
    return result


def owned_conversation(session: Session, project_id: str, user_id: str, session_id: str) -> ChatSession:
    source = session.get(ChatSession, session_id)
    if source is None or source.project_id != project_id or source.user_id != user_id:
        raise APIException(error_code=ErrorCode.CHAT_SESSION_NOT_FOUND, status_code=404)
    return source


def branch_conversation(
    session: Session, source: ChatSession, *, message_id: str, retry: bool, title: str,
) -> tuple[ChatSession, str | None, dict[str, Any]]:
    """Fork the visible dialogue in one transaction. Tool receipts and undo belong to the original."""
    from agent.loop.history import _iter_session_messages_desc, row_metadata

    lock_active_chat_session(session, user_id=source.user_id, project_id=source.project_id)
    history = _iter_session_messages_desc(session, chat_session_id=source.id)
    anchor = next((row for row in history if row.id == message_id), None)
    if anchor is None:
        raise APIException(error_code=ErrorCode.CHAT_MESSAGE_NOT_FOUND, status_code=404)
    question = None
    references = {}
    if retry:
        while anchor is not None and (anchor.role != "user" or row_metadata(anchor).get("kind") == "steering"):
            anchor = next(history, None)
        if anchor is None:
            raise APIException(error_code=ErrorCode.CHAT_MESSAGE_NOT_FOUND, status_code=404)
        question = anchor.content
        references = row_metadata(anchor).get("references") or {}
        anchor = next(history, None)

    active = latest_active_chat_session(session, project_id=source.project_id, user_id=source.user_id)
    if active:
        active.is_active = False
        session.flush()
    branch = ChatSession(project_id=source.project_id, user_id=source.user_id, title=title)
    session.add(branch)
    session.flush()
    later = branch.created_at
    while anchor is not None:
        meta = row_metadata(anchor)
        # New UUIDs must not reorder rows with identical timestamps.
        if anchor.content.strip() and meta.get("consumed_by_model") is not False:
            later = min(anchor.created_at, later - timedelta(microseconds=1))
            refs = meta.get("references") if anchor.role == "user" else None
            session.add(ChatMessage(
                session_id=branch.id, role=anchor.role, content=anchor.content, created_at=later,
                message_metadata=json.dumps({"references": refs}, ensure_ascii=False) if refs else None,
            ))
            branch.message_count += 1
            if branch.message_count % 100 == 0:
                session.flush()
        anchor = next(history, None)
    session.commit()
    session.refresh(branch)
    return branch, question, references


def lock_active_chat_session(session: Session, *, user_id: str, project_id: str) -> None:
    """Serialize active-session reads/writes until the owner commits/rolls back.

    SQLite retains its existing write/commit behavior. PostgreSQL uses the same
    account/project key for API, agent resolution, and message-save fallbacks.
    This helper must not commit: requested-session activation may flush first.
    """
    if session.get_bind().dialect.name == "postgresql":
        session.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
            {"key": f"zenstory:active-chat:{user_id}:{project_id}"},
        )


def latest_active_chat_session(
    session: Session, *, project_id: str, user_id: str | None
) -> ChatSession | None:
    """Select the active chat; the partial unique index enforces one per owner."""
    stmt = select(ChatSession).where(
        ChatSession.project_id == project_id, ChatSession.is_active
    )
    if user_id:
        stmt = stmt.where(ChatSession.user_id == user_id)
    return session.exec(
        stmt.order_by(
            ChatSession.updated_at.desc(), ChatSession.created_at.desc(), ChatSession.id.desc()
        ).limit(1)
    ).first()
