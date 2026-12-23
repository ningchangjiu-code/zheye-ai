"""Per-account endpoints use direct, non-redirecting connections to public addresses."""

import asyncio
import ipaddress
import os
import socket

import httpx


def local_endpoint_allowed(base_url: str) -> bool:
    # An administrator may explicitly point the personal installation at a local model.
    return base_url == os.environ.get("MODEL_LOCAL_BASE_URL", "").strip().rstrip("/")


async def _pin_public_destination(request: httpx.Request) -> None:
    host = request.url.raw_host.decode("ascii")
    endpoints = await asyncio.get_running_loop().getaddrinfo(
        host, request.url.port or 443, type=socket.SOCK_STREAM
    )
    addresses = [ipaddress.ip_address(endpoint[4][0]) for endpoint in endpoints]
    if not addresses or any(not addr.is_global or addr.is_multicast for addr in addresses):
        raise httpx.ConnectError("Model endpoint must be public", request=request)
    # Keep the original Host header and TLS hostname, avoiding another DNS lookup at connect time.
    request.extensions["sni_hostname"] = host
    request.url = request.url.copy_with(host=str(addresses[0]))


def account_http_client(base_url: str) -> httpx.AsyncClient:
    hooks = [] if local_endpoint_allowed(base_url) else [_pin_public_destination]
    return httpx.AsyncClient(
        follow_redirects=False,
        trust_env=False,
        event_hooks={"request": hooks},
    )
