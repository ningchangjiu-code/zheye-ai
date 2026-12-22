"""Persistent writing activity and project-level manuscript statistics."""

from datetime import datetime, timedelta
from typing import Any, Literal

from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import load_only
from sqlmodel import Session, col, func, select

from config.datetime_utils import (
    advance_timestamp,
    beijing_date,
    beijing_day_bounds,
    normalize_datetime_to_utc,
    utcnow,
)
from models import File, Project, WritingActivityBucket
from models.file_model import CONTENT_FILE_TYPES
from services.project_progress import resolve_prose_word_counts
from services.file_tree_rules import lock_project_for_files
from utils.text_metrics import count_added_words

WritingSource = Literal["author", "ai"]
MAX_DAILY_WRITING_GOAL = 1_000_000


def record_writing_activity(
    session: Session,
    *,
    file: File,
    previous_content: str | None,
    new_content: str | None,
    source: WritingSource,
    occurred_at: datetime | None = None,
) -> int:
    """Add one content change's inserted word tokens to its UTC-minute bucket."""
    if file.file_type not in CONTENT_FILE_TYPES:
        return 0

    added_words = count_added_words(previous_content, new_content)
    if added_words == 0:
        return 0

    event_time = normalize_datetime_to_utc(occurred_at or utcnow())
    bucket_start = event_time.replace(second=0, microsecond=0)
    values = {
        "project_id": file.project_id,
        "file_id": file.id,
        "source": source,
        "bucket_start": bucket_start,
        "word_count": added_words,
        "updated_at": event_time,
    }
    statement = insert(WritingActivityBucket).values(**values)
    statement = statement.on_conflict_do_update(
        constraint="uq_writing_activity_project_file_source_minute",
        set_={
            "word_count": WritingActivityBucket.word_count + statement.excluded.word_count,
            "updated_at": statement.excluded.updated_at,
        },
    )
    session.execute(statement)
    return added_words


def _goal_folder_id(project: Project) -> str:
    suffix = "script-folder" if project.project_type == "screenplay" else "draft-folder"
    return f"{project.id}-{suffix}"


def _daily_goal(session: Session, project: Project) -> int:
    folder = session.get(File, _goal_folder_id(project))
    if not folder:
        return 0
    metadata: dict[str, Any] = folder.get_metadata()
    goal = metadata.get("folio_daily_goal", 0)
    return goal if isinstance(goal, int) and not isinstance(goal, bool) and goal >= 0 else 0


def update_daily_goal(
    session: Session,
    project: Project,
    daily_goal: int,
) -> None:
    if not 0 <= daily_goal <= MAX_DAILY_WRITING_GOAL:
        raise ValueError(f"daily_goal must be between 0 and {MAX_DAILY_WRITING_GOAL}")
    lock_project_for_files(session, project.id)
    folder = session.exec(
        select(File).where(File.id == _goal_folder_id(project)).with_for_update()
    ).first()
    if folder is None:
        raise ValueError("The project's manuscript folder is unavailable")
    metadata = folder.get_metadata()
    metadata["folio_daily_goal"] = daily_goal
    folder.set_metadata(metadata)
    folder.updated_at = advance_timestamp(folder.updated_at, now=utcnow())
    session.add(folder)
    session.commit()


def get_writing_stats(
    session: Session,
    project: Project,
    *,
    now: datetime | None = None,
) -> dict[str, int | str]:
    current_time = normalize_datetime_to_utc(now or utcnow())
    day_start, day_end = beijing_day_bounds(current_time)
    prose_files = list(
        session.exec(
        select(File)
        .options(
            # Most saved files already carry a current-revision word-count cache.
            # Load bodies only through resolve_prose_word_counts when a cache misses.
            load_only(File.id, File.project_id, File.file_metadata)
        )
            .where(
                File.project_id == project.id,
                col(File.file_type).in_(CONTENT_FILE_TYPES),
                File.is_deleted.is_(False),
            )
            .order_by(File.id)
        ).all()
    )
    current_words = sum(
        resolve_prose_word_counts(session, prose_files, project_id=project.id).values()
    )

    daily_totals = session.exec(
        select(
            WritingActivityBucket.source,
            func.sum(WritingActivityBucket.word_count),
        )
        .where(
            WritingActivityBucket.project_id == project.id,
            WritingActivityBucket.bucket_start >= day_start,
            WritingActivityBucket.bucket_start < day_end,
        )
        .group_by(WritingActivityBucket.source)
    ).all()
    totals = {source: int(word_count or 0) for source, word_count in daily_totals}

    speed_start = current_time - timedelta(minutes=5)
    recent_author_words = session.exec(
        select(func.coalesce(func.sum(WritingActivityBucket.word_count), 0)).where(
            WritingActivityBucket.project_id == project.id,
            WritingActivityBucket.source == "author",
            WritingActivityBucket.bucket_start >= speed_start,
            WritingActivityBucket.bucket_start <= current_time,
        )
    ).one()

    return {
        "day": beijing_date(current_time).isoformat(),
        "word_count": current_words,
        "author_words": totals.get("author", 0),
        "ai_words": totals.get("ai", 0),
        "words_per_minute": round(int(recent_author_words or 0) / 5),
        "daily_goal": _daily_goal(session, project),
    }
