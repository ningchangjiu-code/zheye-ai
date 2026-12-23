"""Short-lived cross-worker stop commands. Only the stream owner settles the run."""

import asyncio
import json
import os
from collections.abc import Callable

from services.infra.redis_client import get_redis_client
from utils.logger import get_logger

logger = get_logger(__name__)
POLL_SECONDS = 0.75
PENDING_STOP_TTL_S = 60


def _mailbox():
    return get_redis_client() if os.getenv("REDIS_URL") else None


def _key(user_id: str, run_id: str | None, token: str | None) -> str:
    # A server id takes precedence. Client tokens have a separate namespace.
    address = f"run:{run_id}" if run_id else f"token:{token}"
    return f"agent:stop:{user_id}:{address}"


async def forward_stop(
    user_id: str, run_id: str | None, token: str | None, keep_file_ids: list[str],
) -> bool:
    """Acknowledge only after the owner takes the command; early stops can remain pending."""
    client = _mailbox()
    if client is None:
        return False
    key = _key(user_id, run_id, token)
    try:
        await asyncio.to_thread(client.setex, key, PENDING_STOP_TTL_S, json.dumps(keep_file_ids))
        for _ in range(6):
            await asyncio.sleep(0.2)
            if await asyncio.to_thread(client.get, key) is None:
                return True
    except Exception as exc:
        logger.warning("Cross-worker stop unavailable: %s", type(exc).__name__)
    return False


async def watch_stops(
    user_id: str, run_id: str, token: str | None, accept: Callable[[list[str]], bool],
) -> None:
    """Run independently of the HTTP subscriber, even while waiting for first model output."""
    client = _mailbox()
    if client is None:
        return
    keys = [_key(user_id, run_id, None)]
    if token:
        keys.append(_key(user_id, None, token))
    while True:
        try:
            values = await asyncio.to_thread(client.mget, keys)
            for key, raw in zip(keys, values, strict=True):
                if raw is not None:
                    if accept(json.loads(raw)):
                        await asyncio.to_thread(client.delete, key)
                    return
        except Exception as exc:
            logger.warning("Cross-worker stop check unavailable: %s", type(exc).__name__)
            await asyncio.sleep(5)
        await asyncio.sleep(POLL_SECONDS)
