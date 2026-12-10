"""Relay between paired phones and a HeyAgent daemon on this PC.

HeyAgent already has a local control socket (127.0.0.1, token in its control.json). We attach to
it like the TUI does, pass its events to subscribed phones, and pass a fixed list of commands back.
Phones never reach the control socket themselves, and commands HeyAgent's own hooks use (like
approval_request, or shutdown) are not on the list.
"""

from __future__ import annotations

import json
import socket
import threading
import time
from collections import deque
from typing import Any, Callable

from heyremote import paths

ALLOWED_COMMANDS = {
    "talk", "text", "stop", "hangup", "mute", "select", "new_session", "preview_voice",
    "approval_decide", "set_voice", "snapshot", "audio",
}
MAX_TEXT = 4000
MAX_AUDIO_B64 = 3 * 1024 * 1024
ID_KEYS = ("agent", "voice", "id", "decision", "format")


def clean_command(cmd: Any) -> dict[str, Any]:
    """Validate a phone's HeyAgent command. Raises ValueError when it isn't allowed."""
    if not isinstance(cmd, dict) or cmd.get("cmd") not in ALLOWED_COMMANDS:
        raise ValueError("command not allowed")
    out: dict[str, Any] = {"cmd": cmd["cmd"]}
    for k in ID_KEYS:
        if k in cmd and cmd[k] is not None:
            v = str(cmd[k])
            if len(v) > 80:
                raise ValueError(f"{k} too long")
            out[k] = v
    if "text" in cmd:
        out["text"] = str(cmd["text"])[:MAX_TEXT]
    for k in ("value", "cancel"):
        if k in cmd:
            out[k] = bool(cmd[k])
    if out["cmd"] == "approval_decide" and out.get("decision") not in ("allow", "deny", "always"):
        raise ValueError("decision must be allow, deny or always")
    if out["cmd"] == "audio":
        data = cmd.get("data")
        if not isinstance(data, str) or not data or len(data) > MAX_AUDIO_B64:
            raise ValueError("audio too large (max ~2 MB)")
        if out.get("format") not in ("m4a", "aac", "wav", "webm", "3gp", "caf", "mp4"):
            raise ValueError("unsupported audio format")
        out["data"] = data
    return out


class HeyAgentRelay:
    def __init__(self, on_event: Callable[[dict[str, Any]], None]) -> None:
        self.on_event = on_event
        self.connected = False
        self.hello: dict[str, Any] | None = None
        self.recent: deque[dict[str, Any]] = deque(maxlen=120)
        self._sock: socket.socket | None = None
        self._file: Any = None
        self._wlock = threading.Lock()
        self._stop = threading.Event()
        self._wanted = threading.Event()
        self._thread: threading.Thread | None = None

    # The relay only holds HeyAgent's socket open while at least one phone is watching.
    def want(self, yes: bool) -> None:
        if yes:
            self._wanted.set()
            if not self._thread or not self._thread.is_alive():
                self._thread = threading.Thread(target=self._loop, daemon=True, name="heyagent-relay")
                self._thread.start()
        else:
            self._wanted.clear()
            self._close()

    def stop(self) -> None:
        self._stop.set()
        self._wanted.set()
        self._close()

    def status(self) -> dict[str, Any]:
        return {"connected": self.connected, "version": (self.hello or {}).get("version")}

    def send(self, cmd: dict[str, Any]) -> bool:
        with self._wlock:
            if not self._sock:
                return False
            try:
                self._sock.sendall((json.dumps(cmd) + "\n").encode())
                return True
            except OSError:
                return False

    def _close(self) -> None:
        # Shut the socket down rather than closing the reader's file: closing a buffered file that
        # another thread is blocked reading would wait for that read forever.
        with self._wlock:
            sock, self._sock = self._sock, None
        if sock:
            try:
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            try:
                sock.close()
            except OSError:
                pass

    def _set_connected(self, value: bool) -> None:
        if value != self.connected:
            self.connected = value
            if not value:
                self.hello = None
                self.recent.clear()
            self.on_event({"type": "relay", "connected": value})

    def _connect(self) -> bool:
        try:
            info = json.loads(paths.heyagent_control_path().read_text(encoding="utf-8"))
            sock = socket.create_connection(("127.0.0.1", int(info["port"])), timeout=2)
        except (OSError, ValueError, KeyError, json.JSONDecodeError):
            return False
        sock.settimeout(None)
        f = sock.makefile("rb")
        try:
            sock.sendall((json.dumps({"token": info.get("token")}) + "\n").encode())
            hello = json.loads(f.readline().decode() or "{}")
        except (OSError, json.JSONDecodeError):
            sock.close()
            return False
        if hello.get("type") != "hello":
            sock.close()
            return False
        with self._wlock:
            self._sock, self._file = sock, f
        self.hello = hello
        self._set_connected(True)
        self.on_event(hello)
        return True

    def _loop(self) -> None:
        while not self._stop.is_set():
            self._wanted.wait()
            if self._stop.is_set():
                return
            if not self._connect():
                self._set_connected(False)
                time.sleep(1.5)
                continue
            f = self._file
            try:
                for line in f:
                    try:
                        ev = json.loads(line.decode())
                    except json.JSONDecodeError:
                        continue
                    if not isinstance(ev, dict):
                        continue
                    if ev.get("type") == "snapshot":
                        self.hello = {**(self.hello or {}), **{k: v for k, v in ev.items() if k != "type"}}
                    if ev.get("type") != "level":
                        self.recent.append(ev)
                    self.on_event(ev)
            except (OSError, ValueError):
                pass
            self._close()
            try:
                f.close()
            except OSError:
                pass
            self._set_connected(False)
            time.sleep(0.5)
