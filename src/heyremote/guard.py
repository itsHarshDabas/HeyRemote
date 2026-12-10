"""Rate limits, IP blocking and the audit log."""

from __future__ import annotations

import ipaddress
import json
import os
import threading
import time
from collections import defaultdict, deque
from pathlib import Path
from typing import Any

from heyremote import paths


def ip_allowed(ip: str, allow_public: bool) -> bool:
    try:
        addr = ipaddress.ip_address(ip.split("%")[0])
    except ValueError:
        return False
    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped:
        addr = addr.ipv4_mapped
    if addr.is_multicast or addr.is_unspecified:
        return False
    if allow_public:
        return True
    return addr.is_private or addr.is_loopback or addr.is_link_local


class Guard:
    """Counts failures per IP and blocks noisy ones; limits how fast a phone can run things."""

    def __init__(self, failures: int = 5, block_minutes: float = 15, runs_per_minute: int = 20,
                 window_s: float = 600) -> None:
        self.failures = failures
        self.block_s = block_minutes * 60
        self.runs_per_minute = runs_per_minute
        self.window_s = window_s
        self._fails: dict[str, deque[float]] = defaultdict(deque)
        self._blocked: dict[str, float] = {}
        self._runs: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def blocked(self, ip: str) -> float:
        """Seconds left on a block, 0 when the IP may try."""
        with self._lock:
            until = self._blocked.get(ip, 0)
            left = until - time.monotonic()
            if left <= 0:
                self._blocked.pop(ip, None)
                return 0
            return left

    def fail(self, ip: str) -> bool:
        """Record a failed handshake. True when this one got the IP blocked."""
        now = time.monotonic()
        with self._lock:
            q = self._fails[ip]
            q.append(now)
            while q and now - q[0] > self.window_s:
                q.popleft()
            if len(q) >= self.failures:
                self._blocked[ip] = now + self.block_s
                q.clear()
                return True
            # keep the table small if someone sprays from many addresses
            if len(self._fails) > 4096:
                for k in list(self._fails)[:1024]:
                    self._fails.pop(k, None)
            return False

    def allow_run(self, device: str) -> bool:
        now = time.monotonic()
        with self._lock:
            q = self._runs[device]
            while q and now - q[0] > 60:
                q.popleft()
            if len(q) >= self.runs_per_minute:
                return False
            q.append(now)
            return True

    def blocked_list(self) -> dict[str, float]:
        now = time.monotonic()
        with self._lock:
            return {ip: round(t - now) for ip, t in self._blocked.items() if t > now}


class Audit:
    """Append-only JSON-lines log of every connection, pairing and run. Never logs keys or secrets."""

    MAX_BYTES = 5 * 1024 * 1024

    def __init__(self, path: Path | None = None) -> None:
        self.path = path or paths.audit_path()
        self._lock = threading.Lock()

    def log(self, event: str, **data: Any) -> None:
        rec = {"ts": round(time.time(), 3), "event": event, **data}
        line = json.dumps(rec, default=str) + "\n"
        with self._lock:
            try:
                if self.path.exists() and self.path.stat().st_size > self.MAX_BYTES:
                    old = self.path.with_suffix(".log.1")
                    os.replace(self.path, old)
                fd = os.open(self.path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
                with os.fdopen(fd, "a", encoding="utf-8") as f:
                    f.write(line)
            except OSError:
                pass

    def tail(self, n: int = 200) -> list[dict[str, Any]]:
        try:
            lines = self.path.read_text(encoding="utf-8").splitlines()[-n:]
        except OSError:
            return []
        out = []
        for ln in lines:
            try:
                out.append(json.loads(ln))
            except json.JSONDecodeError:
                continue
        return out
