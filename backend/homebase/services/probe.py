"""Runs one check. Only ever reads: it opens a page, a port, or sends one ping."""

from __future__ import annotations

import ipaddress
import platform
import re
import socket
import ssl
import subprocess
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from urllib.parse import urlsplit

import httpx

TIMEOUT = 10.0
CERT_WARN_DAYS = 21
MAX_BODY = 512 * 1024
HOST_RE = re.compile(r"^(?=.{1,253}$)[A-Za-z0-9_]([A-Za-z0-9_.-]*[A-Za-z0-9_])?$")


@dataclass
class Result:
    state: str  # up, warn or down
    reason: str | None = None
    ms: int | None = None


class BadTarget(ValueError):
    """The address can't be used. The message is shown to the person who typed it."""


def split_host(target: str, default_port: int | None = None) -> tuple[str, int | None]:
    """'host', 'host:443', '10.0.0.1:22' or '[fd00::1]:443'."""
    t = target.strip()
    m = re.fullmatch(r"\[([0-9A-Fa-f:.]+)\](?::(\d{1,5}))?", t)
    if m:
        host, port = m.group(1), m.group(2)
    elif t.count(":") > 1:
        host, port = t, None
    else:
        host, _, port = t.partition(":")
    try:
        ipaddress.ip_address(host)
    except ValueError:
        if not HOST_RE.match(host):
            raise BadTarget("Use a name or an IP address, such as 10.0.0.5 or files.example.com.") from None
    if port:
        if not port.isdigit() or not 1 <= int(port) <= 65535:
            raise BadTarget("The port must be a number from 1 to 65535.")
        return host, int(port)
    return host, default_port


def clean_target(kind: str, target: str) -> str:
    """Checks what a person typed and returns it tidied up."""
    t = target.strip()
    if kind == "http":
        if "://" not in t:
            t = "https://" + t
        try:
            u = urlsplit(t)
            port = u.port
        except ValueError:
            raise BadTarget("That web address doesn't look right.") from None
        if u.scheme not in ("http", "https") or not u.hostname:
            raise BadTarget("Start with http:// or https://.")
        if u.username or u.password:
            raise BadTarget("Leave sign-in details out of the address.")
        split_host(f"[{u.hostname}]" if ":" in u.hostname else u.hostname)
        del port
        return t
    if kind == "tcp":
        host, port = split_host(t)
        if port is None:
            raise BadTarget("Add the port after a colon, such as 10.0.0.5:3389.")
        return t
    if kind == "cert":
        t = re.sub(r"^https://", "", t).split("/")[0]
    host, port = split_host(t)
    if kind == "ping" and port is not None:
        raise BadTarget("A ping has no port. Use only the name or IP address.")
    return t


def _addresses(host: str, port: int) -> list[tuple]:
    """Looks the name up and refuses the cloud's internal key service, which no check should ever read."""
    found = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    for *_, addr in found:
        ip = ipaddress.ip_address(addr[0].split("%")[0])
        ip = getattr(ip, "ipv4_mapped", None) or ip
        if ip.is_link_local or ip.is_multicast or ip.is_unspecified or str(ip) in ("168.63.129.16", "fd00:ec2::254"):
            raise BadTarget("That address isn't allowed.")
    return found


def _plain(exc: Exception) -> str:
    text = str(exc).lower()
    if isinstance(exc, BadTarget):
        return str(exc)
    if isinstance(exc, socket.gaierror) or "getaddrinfo" in text or "name or service" in text:
        return "The name couldn't be found"
    if isinstance(exc, httpx.TimeoutException | TimeoutError):
        return f"No answer in {int(TIMEOUT)} seconds"
    if "certificate" in text:
        return "The site's certificate isn't trusted or has expired"
    if isinstance(exc, ConnectionRefusedError) or "refused" in text:
        return "It refused the connection"
    if "unreachable" in text:
        return "The network couldn't reach it"
    return "The connection failed"


def http(target: str, expect_text: str | None, slow_ms: int | None) -> Result:
    start = time.monotonic()
    url = target
    with httpx.Client(timeout=TIMEOUT, follow_redirects=False, trust_env=False, headers={"user-agent": "Homebase check"}) as c:
        for _ in range(6):
            u = urlsplit(url)
            _addresses(u.hostname or "", u.port or (443 if u.scheme == "https" else 80))
            with c.stream("GET", url) as r:
                if r.is_redirect and r.headers.get("location"):
                    url = str(r.url.join(r.headers["location"]))
                    if urlsplit(url).scheme not in ("http", "https"):
                        return Result("down", "It redirects somewhere that isn't a website")
                    continue
                if r.status_code >= 400:
                    return Result("down", f"The page answered with error {r.status_code}")
                if expect_text:
                    body = b""
                    for chunk in r.iter_bytes():
                        body += chunk
                        if len(body) > MAX_BODY or time.monotonic() - start > TIMEOUT * 2:
                            break
                    if expect_text.lower() not in body.decode(r.encoding or "utf-8", "replace").lower():
                        return Result("down", "The page opened, but the expected words weren't on it")
            break
        else:
            return Result("down", "It keeps redirecting")
    ms = round((time.monotonic() - start) * 1000)
    if slow_ms and ms > slow_ms:
        return Result("warn", f"Slow: took {ms / 1000:.1f} seconds", ms)
    return Result("up", None, ms)


def tcp(target: str, slow_ms: int | None) -> Result:
    host, port = split_host(target)
    _addresses(host, port or 0)
    start = time.monotonic()
    with socket.create_connection((host, port or 0), timeout=TIMEOUT):
        ms = round((time.monotonic() - start) * 1000)
    if slow_ms and ms > slow_ms:
        return Result("warn", f"Slow: took {ms / 1000:.1f} seconds", ms)
    return Result("up", None, ms)


def ping(target: str) -> Result:
    host, _ = split_host(target)
    addr = _addresses(host, 0)[0][4][0]  # ping the address that was checked, so nothing odd reaches the command
    win = platform.system() == "Windows"
    args = ["ping", "-n", "1", "-w", "4000", addr] if win else ["ping", "-c", "1", "-W", "4", addr]
    start = time.monotonic()
    try:
        done = subprocess.run(args, capture_output=True, timeout=TIMEOUT, check=False)
    except subprocess.TimeoutExpired:
        return Result("down", "It didn't answer the ping")
    # Windows reports success for "destination unreachable", so look for a real reply too.
    if done.returncode == 0 and (not win or b"TTL" in done.stdout.upper() or ":" in addr):
        m = re.search(rb"[=<]\s*(\d+(?:\.\d+)?)\s*ms", done.stdout)
        return Result("up", None, round(float(m.group(1))) if m else round((time.monotonic() - start) * 1000))
    return Result("down", "It didn't answer the ping")


def cert(target: str) -> Result:
    host, port = split_host(target, 443)
    _addresses(host, port or 443)
    ctx = ssl.create_default_context()
    with socket.create_connection((host, port or 443), timeout=TIMEOUT) as raw, ctx.wrap_socket(raw, server_hostname=host) as s:
        info = s.getpeercert() or {}
    ends = datetime.fromtimestamp(ssl.cert_time_to_seconds(str(info["notAfter"])), UTC)
    days = (ends - datetime.now(UTC)).days
    if days < CERT_WARN_DAYS:
        return Result("warn", f"The certificate runs out in {days} day{'' if days == 1 else 's'}")
    return Result("up")


def run(kind: str, target: str, expect_text: str | None = None, slow_ms: int | None = None) -> Result:
    try:
        if kind == "http":
            return http(target, expect_text, slow_ms)
        if kind == "tcp":
            return tcp(target, slow_ms)
        if kind == "ping":
            return ping(target)
        return cert(target)
    except Exception as exc:  # every failure becomes a plain sentence, whatever library raised it
        return Result("down", _plain(exc))
