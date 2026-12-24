"""The PC's identity key, the list of paired phones and the one-time pairing ticket."""

from __future__ import annotations

import json
import socket
import threading
import time
from pathlib import Path
from typing import Any

from nacl.public import PrivateKey

from heyremote import paths
from heyremote.crypto import b64d, b64e, fingerprint, random_secret

PAIR_TTL_S = 300
PAIR_MAX_TRIES = 3


def load_identity(path: Path | None = None) -> PrivateKey:
    """This PC's key, made on the first start. Phones know the PC by it, so it is only ever replaced
    when it is damaged: a file that can't be read right now is an error, not a reason for a new key."""
    path = path or paths.identity_path()
    for _ in range(20):
        try:
            raw = b64d(path.read_text(encoding="utf-8").strip())
        except FileNotFoundError:
            key = PrivateKey.generate()
            if paths.create_private(path, b64e(bytes(key)) + "\n"):
                return key
            continue  # the server and `heyremote pair` can both be the first, and must end up with one key
        except ValueError:
            raw = b""
        if len(raw) == 32:
            return PrivateKey(raw)
        time.sleep(0.05)  # somebody may be writing it
    key = PrivateKey.generate()
    paths.write_private(path, b64e(bytes(key)) + "\n")
    return key


class Devices:
    """Paired phones: {public key (b64): {name, paired_at, last_seen, last_ip}}. Thread-safe."""

    def __init__(self, path: Path | None = None) -> None:
        self.path = path or paths.devices_path()
        self._lock = threading.Lock()
        self._mtime = -1.0
        self._data: dict[str, dict[str, Any]] = {}
        self._reload()

    def _reload(self) -> bool:
        """Read the list again if it changed. False when it is there but can't be read."""
        try:
            m = self.path.stat().st_mtime
        except FileNotFoundError:
            self._data, self._mtime = {}, -1.0
            return True
        except OSError:
            self._data, self._mtime = {}, -1.0
            return False
        if m == self._mtime:
            return True
        for _ in range(5):
            try:
                d = json.loads(self.path.read_text(encoding="utf-8"))
                self._data, self._mtime = (d if isinstance(d, dict) else {}), m
                return True
            except PermissionError:  # Windows, for a moment, while another process replaces the file
                time.sleep(0.02)
            except (OSError, ValueError):
                break
        self._data, self._mtime = {}, -1.0  # unreadable: nobody gets in
        return False

    def _save(self) -> None:
        paths.write_private(self.path, json.dumps(self._data, indent=2))
        try:
            self._mtime = self.path.stat().st_mtime
        except OSError:
            pass

    def get(self, pub: str) -> dict[str, Any] | None:
        """Looked up fresh from disk, so `heyremote devices revoke` takes effect on the next connect."""
        with self._lock:
            self._reload()
            d = self._data.get(pub)
            return dict(d) if d else None

    def all(self) -> dict[str, dict[str, Any]]:
        with self._lock:
            self._reload()
            return {k: dict(v) for k, v in self._data.items()}

    def paired(self) -> set[str] | None:
        """The public keys on the list, or None when it can't be read right now. Not being able to read
        it keeps new phones out, but it doesn't mean that the connected ones were removed."""
        with self._lock:
            return set(self._data) if self._reload() else None

    def add(self, pub: str, name: str) -> None:
        with self._lock:
            self._reload()
            self._data[pub] = {"name": name[:60] or "Phone", "paired_at": time.time(), "last_seen": None,
                               "last_ip": None, "fingerprint": fingerprint(b64d(pub))}
            self._save()

    def seen(self, pub: str, ip: str) -> None:
        with self._lock:
            self._reload()
            if pub in self._data:
                self._data[pub]["last_seen"] = time.time()
                self._data[pub]["last_ip"] = ip
                self._save()

    def revoke(self, key: str) -> list[str]:
        """Remove by public key, fingerprint or name (case-insensitive). Returns names removed."""
        with self._lock:
            self._reload()
            k = key.strip().lower()
            gone = [p for p, d in self._data.items()
                    if p == key or str(d.get("fingerprint", "")).lower() == k or str(d.get("name", "")).lower() == k]
            names = [self._data.pop(p).get("name", "?") for p in gone]
            if gone:
                self._save()
            return names


class PairingTicket:
    """A pairing window opened on the PC (by `heyremote pair` or the TUI). One phone, five minutes.

    It lives in pairing.json, readable only by this user, so the PC's own user must be at the
    keyboard to let a new phone in.
    """

    def __init__(self, path: Path | None = None) -> None:
        self.path = path or paths.pairing_path()

    def open(self, ttl: float = PAIR_TTL_S) -> bytes:
        secret = random_secret(16)
        paths.write_private(self.path, json.dumps({"secret": b64e(secret), "expires": time.time() + ttl,
                                                   "tries": 0, "paired": None}))
        return secret

    def read(self) -> dict[str, Any] | None:
        try:
            d = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return None
        return d if isinstance(d, dict) else None

    def active_secret(self) -> bytes | None:
        d = self.read()
        if not d or d.get("paired") or time.time() > float(d.get("expires", 0)):
            return None
        if int(d.get("tries", 0)) >= PAIR_MAX_TRIES:
            return None
        try:
            return b64d(d["secret"])
        except (KeyError, ValueError):
            return None

    def failed(self) -> None:
        d = self.read()
        if d:
            d["tries"] = int(d.get("tries", 0)) + 1
            paths.write_private(self.path, json.dumps(d))

    def used(self, name: str) -> None:
        """Burn the ticket: the secret can never be used again."""
        paths.write_private(self.path, json.dumps({"paired": name, "expires": 0}))

    def close(self) -> None:
        try:
            self.path.unlink()
        except OSError:
            pass


def lan_addresses() -> list[str]:
    """This PC's private IPv4 addresses, most likely LAN one first."""
    found: list[str] = []
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))  # no packet is sent; just asks the OS for the default route
        found.append(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip not in found:
                found.append(ip)
    except OSError:
        pass
    import ipaddress

    keep = [ip for ip in found if ipaddress.ip_address(ip).is_private and not ip.startswith("127.")]
    return keep or ["127.0.0.1"]


def pair_uri(identity: PrivateKey, secret: bytes, hosts: list[str], port: int, name: str) -> str:
    from urllib.parse import quote

    return (f"heyremote://pair?v=1&h={','.join(hosts)}&p={port}&k={b64e(bytes(identity.public_key))}"
            f"&s={b64e(secret)}&n={quote(name[:40])}")
