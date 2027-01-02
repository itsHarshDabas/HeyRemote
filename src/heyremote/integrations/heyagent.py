"""Relay between paired phones and a HeyAgent daemon on this PC.

HeyAgent already has a local control socket (127.0.0.1, token in its control.json). We attach to
it like the TUI does, pass its events to subscribed phones, and pass a fixed list of commands back.
Phones never reach the control socket themselves, and commands HeyAgent's own hooks use (like
approval_request, or shutdown) are not on the list.
"""

from __future__ import annotations

import json
import re
import socket
import threading
import time
from collections import deque
from typing import Any, Callable

from heyremote import paths

ALLOWED_COMMANDS = frozenset({
    "talk", "text", "stop", "hangup", "mute", "select", "new_session", "preview_voice",
    "approval_decide", "set_voice", "snapshot", "audio", "models", "set_model", "set_permission",
})
MAX_TEXT = 4000
MAX_AUDIO_B64 = 3 * 1024 * 1024
AUDIO_FORMATS = ("m4a", "aac", "wav", "webm", "3gp", "caf", "mp4")
ID_KEYS = ("agent", "voice", "id", "decision", "format")
PERMISSIONS = ("ask", "read-only", "approve-all", "")  # "" is the agent's own settings
# The same characters HeyAgent takes in a model id. It ends up in a program's arguments on the PC.
MODEL_ID = re.compile(r"[A-Za-z0-9][\w.:/@+\[\]-]{0,199}", re.ASCII)

NOTICES = 50
HISTORY = 200  # past events a phone gets when it opens HeyAgent
HELLO_TIMEOUT_S = 5.0
# Only meaningful the moment they happen. In the history they would push the conversation out of it:
# one long streamed reply is hundreds of `partial` events.
MOMENTARY = frozenset({
    "level", "partial", "snapshot", "speaking", "hearing", "user_speaking", "user_quiet", "models", "relay", "notice",
})


def notices(after: Any = 0) -> list[dict[str, Any]]:
    """What HeyAgent wants you to know wherever you are, newer than `after`. HeyAgent keeps the last ones in a file,
    so a phone that was out of reach gets them later, also when HeyAgent has stopped since."""
    try:
        data = json.loads(paths.heyagent_control_path().with_name("notices.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    after = after if isinstance(after, int) else 0
    return [{"id": n["id"], "kind": str(n.get("kind") or ""), "title": str(n.get("title") or "")[:200],
             "text": str(n.get("text") or "")[:1000]}
            for n in (data if isinstance(data, list) else [])[-NOTICES:]
            if isinstance(n, dict) and isinstance(n.get("id"), int) and n["id"] > after]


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
    for k in ("value", "cancel", "refresh"):
        if k in cmd:
            out[k] = bool(cmd[k])
    if out["cmd"] == "approval_decide" and out.get("decision") not in ("allow", "deny", "always"):
        raise ValueError("decision must be allow, deny or always")
    if out["cmd"] == "set_model":
        model = cmd.get("model")
        if not isinstance(model, str) or (model and not MODEL_ID.fullmatch(model)):
            raise ValueError("that is not a model name")
        out["model"] = model
    if out["cmd"] == "set_permission":
        if cmd.get("mode") not in PERMISSIONS:
            raise ValueError("mode must be ask, read-only or approve-all")
        out["mode"] = cmd["mode"]
    if out["cmd"] == "audio":
        data = cmd.get("data")
        if not isinstance(data, str) or not data or len(data) > MAX_AUDIO_B64:
            raise ValueError("audio too large (max ~2 MB)")
        if out.get("format") not in AUDIO_FORMATS:
            raise ValueError("unsupported audio format")
        out["data"] = data
    return out


class Mirror:
    """What a phone needs to catch up with HeyAgent: how things are now, and the conversation so far.

    HeyAgent sends a full picture when we attach and again after some changes. In between, single events
    say what changed. They are worked into the picture here, so a phone that opens HeyAgent while another
    one is watching doesn't get to see how things were a while ago.
    """

    def __init__(self) -> None:
        self.connected = False
        self.now: dict[str, Any] | None = None
        self.history: deque[dict[str, Any]] = deque(maxlen=HISTORY)

    def apply(self, ev: dict[str, Any]) -> None:
        t = ev.get("type")
        if t == "relay":
            self.connected = bool(ev.get("connected"))
            if not self.connected:
                self.now = None
                self.history.clear()
            return
        if t == "hello":
            self.now = dict(ev)
            self.history.clear()  # it follows with its own
            return
        if t not in MOMENTARY:
            self.history.append(ev)
        if self.now is None or ev.get("replay"):
            return
        if t == "snapshot":
            self.now.update({k: v for k, v in ev.items() if k not in ("type", "ts")})
        elif t == "state":
            self.now.update(state=ev.get("state"), active=ev.get("agent"), muted=bool(ev.get("muted")))
            if ev.get("selected"):
                self.now["selected"] = ev["selected"]
        elif t == "wake":  # moving a call to another agent is not always followed by a state
            self.now.update(active=ev.get("agent"), selected=ev.get("agent"))
        elif t == "approval":
            self.now["approval"] = {k: v for k, v in ev.items() if k not in ("type", "ts")}
        elif t == "approval_result" and (self.now.get("approval") or {}).get("id") == ev.get("id"):
            self.now["approval"] = None

    def catch_up(self) -> list[dict[str, Any]]:
        """The events that bring a phone up to date, in order."""
        events: list[dict[str, Any]] = [{"type": "relay", "connected": self.connected}]
        if self.connected and self.now is not None:
            events.append(self.now)
            events += ({**ev, "replay": True} for ev in self.history)
        return events

    def summary(self) -> dict[str, Any]:
        """For the PC's own screens: `heyremote status` and the TUI."""
        now = self.now or {}
        name = now.get("active") or now.get("selected")
        agent = next((a for a in now.get("agents") or [] if isinstance(a, dict) and a.get("name") == name), {})
        return {"connected": self.connected, "version": now.get("version"), "state": now.get("state"),
                "agent": agent.get("label"), "model": agent.get("model_name"),
                "permission": agent.get("permission_name")}


class HeyAgentRelay:
    """Holds HeyAgent's control socket open while at least one phone is watching.

    `on_event` is called from the reading thread with HeyAgent's events, and with
    {"type": "relay", "connected": ...} when HeyAgent comes and goes.
    """

    def __init__(self, on_event: Callable[[dict[str, Any]], None]) -> None:
        self.on_event = on_event
        self._connected = False
        self._sock: socket.socket | None = None
        self._file: Any = None
        self._wlock = threading.Lock()
        self._stop = threading.Event()
        self._wanted = threading.Event()
        self._thread: threading.Thread | None = None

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
        if value != self._connected:
            self._connected = value
            self.on_event({"type": "relay", "connected": value})

    def _connect(self) -> bool:
        try:
            info = json.loads(paths.heyagent_control_path().read_text(encoding="utf-8"))
            sock = socket.create_connection(("127.0.0.1", int(info["port"])), timeout=2)
        except (OSError, ValueError, KeyError, TypeError):
            return False
        # Keep a time limit until HeyAgent has answered. After a crash the port in control.json can
        # belong to some other program, which would never say hello and hang us here.
        sock.settimeout(HELLO_TIMEOUT_S)
        f = sock.makefile("rb")
        try:
            sock.sendall((json.dumps({"token": info.get("token")}) + "\n").encode())
            hello = json.loads(f.readline().decode() or "{}")
            sock.settimeout(None)
        except (OSError, ValueError):
            sock.close()
            return False
        if not isinstance(hello, dict) or hello.get("type") != "hello":
            sock.close()
            return False
        with self._wlock:
            self._sock, self._file = sock, f
        if not self._wanted.is_set():  # the last phone left while we were connecting
            self._close()
            return False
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
                self._stop.wait(1.5)
                continue
            f = self._file
            try:
                for line in f:
                    try:
                        ev = json.loads(line.decode())
                    except ValueError:
                        continue
                    if isinstance(ev, dict):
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
