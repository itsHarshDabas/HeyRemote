"""The HeyRemote server: WebSocket on the LAN, every message end-to-end encrypted after a one-RTT
handshake (see crypto.py), then a small set of operations for paired phones."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import time
import uuid
from dataclasses import dataclass, field
from typing import Any

from nacl.exceptions import CryptoError
from websockets.asyncio.server import ServerConnection, serve
from websockets.exceptions import ConnectionClosed

from heyremote import PROTOCOL, __version__, paths
from heyremote.config import ActionStore, load_settings
from heyremote.crypto import Channel, HandshakeError, b64d, b64e, fingerprint, server_handshake
from heyremote.guard import Audit, Guard, ip_allowed
from heyremote.integrations.heyagent import ALLOWED_COMMANDS, HeyAgentRelay, Mirror, clean_command, notices
from heyremote.runner import run_action
from heyremote.store import Devices, PairingTicket, load_identity

log = logging.getLogger("heyremote")
HANDSHAKE_TIMEOUT = 10
MAX_HELLO = 512
MAX_PER_IP = 4
MAX_BACKLOG = 4000  # unsent messages before a phone that stopped reading is let go
LEVEL_BACKLOG = 10  # loudness readings are only worth sending to a phone that keeps up
RUNS_KEPT = 10  # per phone, so that it finds its runs again when it comes back
RUN_TAIL = 4000  # characters of each one's output it gets then


@dataclass
class Run:
    """A script a phone started. It belongs to the phone, not to the connection: phones drop off the
    network every time their screen locks, and that must not end a script halfway."""

    rid: str
    action: str
    label: str
    out: str = ""
    done: bool = False
    code: int | None = None
    how: str = ""
    cancel: asyncio.Event = field(default_factory=asyncio.Event)

    def public(self) -> dict[str, Any]:
        return {"rid": self.rid, "action": self.action, "label": self.label, "out": self.out[-RUN_TAIL:],
                "done": self.done, "code": self.code, "how": self.how}


class Session:
    """One connected phone. Everything for it goes through one queue, because the counter nonce needs
    messages sealed and sent in order, and because a phone that stops reading must not hold up others."""

    def __init__(self, server: "Server", ws: ServerConnection, ch: Channel, pub: str, name: str, ip: str) -> None:
        self.server, self.ws, self.ch, self.pub, self.name, self.ip = server, ws, ch, pub, name, ip
        self.id = uuid.uuid4().hex[:8]
        self.watch_heyagent = False
        self._closing = False
        self._outbox: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        self._writer = asyncio.create_task(self._write())

    def send(self, obj: dict[str, Any]) -> None:
        if self._closing:
            return
        waiting = self._outbox.qsize()
        if waiting >= MAX_BACKLOG:
            self.close("too slow")
        elif not (waiting > LEVEL_BACKLOG and obj.get("t") == "ha" and obj["ev"].get("type") == "level"):
            self._outbox.put_nowait(obj)

    async def _write(self) -> None:
        try:
            while True:
                await self.ws.send(self.ch.seal(await self._outbox.get()))
        except (ConnectionClosed, OSError):
            pass

    def close(self, reason: str) -> None:
        if self._closing:
            return
        self._closing = True
        self._writer.cancel()
        self.server.spawn(self.ws.close(1008, reason))

    def ended(self) -> None:
        self._writer.cancel()


class Server:
    def __init__(self, settings: dict[str, Any] | None = None) -> None:
        self.cfg = settings or load_settings()
        s, lim = self.cfg["server"], self.cfg["limits"]
        self.identity = load_identity()
        self.devices = Devices()
        self.ticket = PairingTicket()
        self.actions = ActionStore()
        self.audit = Audit()
        self.guard = Guard(int(lim["handshake_failures"]), float(lim["block_minutes"]), int(lim["runs_per_minute"]))
        self.sessions: dict[str, Session] = {}
        self.runs: dict[str, dict[str, Run]] = {}  # phone's public key -> its runs, oldest first
        self._tasks: set[asyncio.Task[None]] = set()
        self.per_ip: dict[str, int] = {}
        self.loop: asyncio.AbstractEventLoop | None = None
        self.relay = HeyAgentRelay(self._relay_event) if self.cfg["heyagent"].get("enabled", True) else None
        self.heyagent = Mirror()
        self.started = time.time()
        self.port = int(s["port"])

    def spawn(self, work: Any) -> None:
        """Run a coroutine on the side (asyncio itself only keeps a weak reference to it)."""
        task = asyncio.ensure_future(work)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    # ----------------------------------------------------------------- relay
    def _relay_event(self, ev: dict[str, Any]) -> None:
        """From the relay's thread."""
        if self.loop is not None and not self.loop.is_closed():
            self.loop.call_soon_threadsafe(self._heyagent_event, ev)

    def _heyagent_event(self, ev: dict[str, Any]) -> None:
        if ev.get("type") == "whatsapp":
            return  # the settings of its WhatsApp plugin, with names and chats. Only for HeyAgent's own page
        # Both in one step on the event loop: a phone that starts watching gets every event exactly once.
        self.heyagent.apply(ev)
        for sess in self.sessions.values():
            if sess.watch_heyagent:
                sess.send({"t": "ha", "ev": ev})

    def _update_relay_want(self) -> None:
        if self.relay:
            self.relay.want(any(s.watch_heyagent for s in self.sessions.values()))

    # ------------------------------------------------------------ handshake
    async def _handshake(self, ws: ServerConnection, ip: str) -> Session | None:
        raw = await asyncio.wait_for(ws.recv(), HANDSHAKE_TIMEOUT)
        if not isinstance(raw, str) or len(raw) > MAX_HELLO:
            raise HandshakeError("bad hello")
        hello = json.loads(raw)
        if not isinstance(hello, dict) or hello.get("t") != "hello" or hello.get("v") != PROTOCOL:
            raise HandshakeError("bad hello")
        mode = hello.get("mode")
        if mode not in ("session", "pair"):
            raise HandshakeError("bad mode")
        c_static, c_eph = b64d(hello.get("cs", "")), b64d(hello.get("ce", ""))
        if len(c_static) != 32 or len(c_eph) != 32 or c_static == c_eph:
            raise HandshakeError("bad keys")
        pub = b64e(c_static)

        psk = b""
        known = self.devices.get(pub) if mode == "session" else None
        if mode == "pair":
            secret = self.ticket.active_secret()
            # No open pairing window: carry on with a random secret so the reply looks the same
            # either way, and the attempt fails at the first message.
            psk = secret if secret is not None else os.urandom(16)
        s_eph, ch = server_handshake(self.identity, c_static, c_eph, mode, psk)
        if mode == "session" and known is None:
            ch = Channel(os.urandom(32), os.urandom(32))  # unknown phone: same reply, unusable keys
        await ws.send(json.dumps({"t": "welcome", "v": PROTOCOL, "se": b64e(s_eph)}))

        frame = await asyncio.wait_for(ws.recv(), HANDSHAKE_TIMEOUT)
        if not isinstance(frame, bytes) or len(frame) > 4096:
            raise HandshakeError("bad auth")
        try:
            auth = ch.open(frame)
        except (CryptoError, ValueError):
            if mode == "pair":
                self.ticket.failed()
            raise HandshakeError("pairing secret or device key did not match" if mode == "pair"
                                 else "unknown or revoked phone") from None
        if not isinstance(auth, dict) or auth.get("t") != "auth":
            raise HandshakeError("bad auth")
        if mode == "pair":
            # Check the ticket again right before using it: two phones racing with the same QR code
            # can't both get in (nothing awaits between this check and burning the ticket).
            if secret is None or self.ticket.active_secret() != secret:
                raise HandshakeError("no pairing window open")
            name = str(auth.get("name") or "Phone")[:60]
            self.devices.add(pub, name)
            self.ticket.used(name)
            self.audit.log("paired", device=name, ip=ip, fingerprint=fingerprint(c_static))
        else:
            name = known["name"] if known else "?"
        self.devices.seen(pub, ip)
        return Session(self, ws, ch, pub, name, ip)

    # --------------------------------------------------------------- connect
    async def handler(self, ws: ServerConnection) -> None:
        ip = str(ws.remote_address[0]) if ws.remote_address else "?"
        if not ip_allowed(ip, bool(self.cfg["server"].get("allow_public_ips"))):
            self.audit.log("refused", ip=ip, reason="not a LAN address")
            await ws.close(1008, "not allowed")
            return
        left = self.guard.blocked(ip)
        if left:
            await ws.close(1008, "blocked")
            return
        if (len(self.sessions) >= int(self.cfg["server"]["max_connections"])
                or self.per_ip.get(ip, 0) >= MAX_PER_IP):
            await ws.close(1013, "busy")
            return
        self.per_ip[ip] = self.per_ip.get(ip, 0) + 1
        sess: Session | None = None
        try:
            try:
                sess = await self._handshake(ws, ip)
            except asyncio.TimeoutError:
                # A phone that fell asleep or lost its network guessed nothing: it may try again.
                self.audit.log("handshake_failed", ip=ip, reason="too slow", blocked=False)
                await ws.close(1008, "timeout")
                return
            except (HandshakeError, ValueError, json.JSONDecodeError, CryptoError) as e:
                blocked = self.guard.fail(ip)
                self.audit.log("handshake_failed", ip=ip, reason=str(e) or type(e).__name__, blocked=blocked)
                await ws.close(1008, "denied")
                return
            if sess is None:
                return
            self.sessions[sess.id] = sess
            self.audit.log("connected", device=sess.name, ip=ip)
            sess.send(self.info(sess))
            async for frame in ws:
                if not isinstance(frame, bytes):
                    break
                try:
                    msg = sess.ch.open(frame)
                except (CryptoError, ValueError):
                    self.audit.log("bad_frame", device=sess.name, ip=ip)
                    break  # tampered, replayed or out of order: drop the whole session
                if isinstance(msg, dict):
                    self.dispatch(sess, msg)
        except ConnectionClosed:
            pass
        finally:
            self.per_ip[ip] = self.per_ip.get(ip, 1) - 1
            if self.per_ip[ip] <= 0:
                self.per_ip.pop(ip, None)
            if sess:
                sess.ended()
                self.sessions.pop(sess.id, None)
                self._update_relay_want()
                self.audit.log("disconnected", device=sess.name, ip=ip)

    # -------------------------------------------------------------- dispatch
    def info(self, sess: Session) -> dict[str, Any]:
        acts = self.actions.refresh()
        return {
            "t": "ready", "name": self.cfg["server"]["name"], "version": __version__, "device": sess.name,
            "actions": [a.public() for a in acts.values()], "actions_error": self.actions.error,
            "runs": [r.public() for r in self.runs.get(sess.pub, {}).values()],
            "now": time.time(),  # the phone's clock can be off, and some of HeyAgent's events carry a time
            "heyagent": {"connected": self.heyagent.connected, "enabled": self.relay is not None,
                         "start_action": self.cfg["heyagent"].get("start_action"),
                         "stop_action": self.cfg["heyagent"].get("stop_action"),
                         "commands": sorted(ALLOWED_COMMANDS), "notices": self.relay is not None,
                         "approve_all": bool(self.cfg["heyagent"].get("approve_all_from_phone", True))},
        }

    def dispatch(self, sess: Session, msg: dict[str, Any]) -> None:
        op = msg.get("op")
        rid = str(msg.get("rid") or "")[:40]
        if op == "ping":
            sess.send({"t": "pong", "rid": rid})
        elif op == "info":
            sess.send({**self.info(sess), "rid": rid})
        elif op == "run":
            self.start_run(sess, msg, rid)
        elif op == "cancel":
            run = self.runs.get(sess.pub, {}).get(rid)
            if run:
                run.cancel.set()
        elif op == "ha.watch":
            if not self.relay:
                sess.send({"t": "error", "rid": rid, "message": "HeyAgent relay is turned off on the PC"})
                return
            sess.watch_heyagent = bool(msg.get("on", True))
            self._update_relay_want()
            if sess.watch_heyagent:
                for ev in self.heyagent.catch_up():
                    sess.send({"t": "ha", "ev": ev})
        elif op == "notices":
            sess.send({"t": "notices", "rid": rid, "notices": notices(msg.get("after")) if self.relay else []})
        elif op == "ha.cmd":
            if self.relay:
                self.heyagent_command(sess, msg.get("cmd"), rid)
        else:
            sess.send({"t": "error", "rid": rid, "message": "unknown operation"})

    def heyagent_command(self, sess: Session, raw: Any, rid: str) -> None:
        try:
            cmd = clean_command(raw)
            if (cmd["cmd"] == "set_permission" and cmd["mode"] == "approve-all"
                    and not self.cfg["heyagent"].get("approve_all_from_phone", True)):
                raise ValueError("This PC doesn't let phones turn on \"Approve all\"")
        except ValueError as e:
            sess.send({"t": "error", "rid": rid, "message": str(e)})
            return
        if not self.relay or not self.relay.send(cmd):
            sess.send({"t": "error", "rid": rid, "message": "HeyAgent is not running"})
            return
        # What decides about your files and commands is written down.
        if cmd["cmd"] == "approval_decide":
            asked = self.heyagent.now.get("approval") if self.heyagent.now else None
            about = asked if asked and asked.get("id") == cmd.get("id") else {}
            self.audit.log("heyagent_approval", device=sess.name, decision=cmd["decision"],
                           agent=about.get("agent"), asked=str(about.get("summary") or "")[:200] or None)
        elif cmd["cmd"] == "set_permission":
            self.audit.log("heyagent_permission", device=sess.name, agent=cmd.get("agent"),
                           mode=cmd["mode"] or "own settings")
        elif cmd["cmd"] == "set_model":
            self.audit.log("heyagent_model", device=sess.name, agent=cmd.get("agent"),
                           model=cmd["model"] or "default")

    def start_run(self, sess: Session, msg: dict[str, Any], rid: str) -> None:
        def refuse(why: str) -> None:
            sess.send({"t": "run_exit", "rid": rid, "code": None, "how": "error", "message": why})

        action = self.actions.refresh().get(str(msg.get("action", "")))
        if not action:
            return refuse("That action is not in this PC's allowlist.")
        try:
            argv = action.argv(msg.get("params"))
        except ValueError as e:
            return refuse(str(e))
        rid = rid or uuid.uuid4().hex[:8]
        runs = self.runs.setdefault(sess.pub, {})
        if rid in runs and not runs[rid].done:
            return  # the same request again
        running = sum(not r.done for r in runs.values())
        if running >= int(self.cfg["limits"]["concurrent_runs"]) or not self.guard.allow_run(sess.pub):
            self.audit.log("run_limited", device=sess.name, action=action.id)
            return refuse("Too many runs right now. Try again in a minute.")
        runs.pop(rid, None)
        run = runs[rid] = Run(rid, action.id, action.label)
        for old in [r for r in runs.values() if r.done][:max(0, len(runs) - RUNS_KEPT)]:
            del runs[old.rid]
        self.audit.log("run", device=sess.name, ip=sess.ip, action=action.id, argv=argv)
        pub, name = sess.pub, sess.name

        def tell(obj: dict[str, Any]) -> None:
            for s in self.sessions.values():
                if s.pub == pub:
                    s.send({**obj, "rid": rid})

        async def out(text: str) -> None:
            run.out += text
            tell({"t": "run_out", "text": text})

        async def go() -> None:
            started = time.monotonic()
            try:
                run.code, run.how = await run_action(action, argv, out, run.cancel)
            except Exception as e:  # never let one run take the server down
                run.how = "error"
                await out(f"{type(e).__name__}: {e}\n")
            run.done = True
            self.audit.log("run_done", device=name, action=action.id, code=run.code, how=run.how,
                           seconds=round(time.monotonic() - started, 1))
            tell({"t": "run_exit", "code": run.code, "how": run.how})

        tell({"t": "run_start", "action": action.id})
        self.spawn(go())

    def drop_removed(self) -> None:
        """Hang up on phones that were removed while they were connected, and stop what they started."""
        known = self.devices.paired()
        if known is None:
            return
        for sess in list(self.sessions.values()):
            if sess.pub not in known:
                self.audit.log("removed", device=sess.name, ip=sess.ip)
                sess.close("removed")
        for pub in [p for p in self.runs if p not in known]:
            for run in self.runs.pop(pub).values():
                run.cancel.set()

    async def _stop_runs(self) -> None:
        for runs in self.runs.values():
            for run in runs.values():
                run.cancel.set()
        if self._tasks:
            await asyncio.wait(self._tasks, timeout=3)

    # ------------------------------------------------------------------ run
    def write_status(self) -> None:
        status = {
            "pid": os.getpid(), "version": __version__, "port": self.port, "started": self.started,
            "updated": time.time(),
            "sessions": [{"device": s.name, "ip": s.ip, "heyagent": s.watch_heyagent} for s in self.sessions.values()],
            "blocked": self.guard.blocked_list(),
            "heyagent": self.heyagent.summary() if self.relay else None,
            "actions_error": self.actions.error,
        }
        try:
            paths.write_private(paths.config_dir() / "status.json", json.dumps(status))
        except OSError:
            pass

    async def serve_forever(self, stop: asyncio.Event | None = None) -> None:
        self.loop = asyncio.get_running_loop()
        s = self.cfg["server"]
        stop = stop or asyncio.Event()
        async with serve(self.handler, s["host"], self.port, max_size=int(s["max_message_kb"]) * 1024,
                         ping_interval=20, ping_timeout=20, open_timeout=10, compression=None,
                         server_header=None) as srv:
            sockets = list(srv.sockets)
            if sockets and self.port == 0:
                self.port = sockets[0].getsockname()[1]
            self.audit.log("server_started", port=self.port, version=__version__)
            log.info("HeyRemote %s listening on %s:%s", __version__, s["host"], self.port)
            try:
                while not stop.is_set():
                    self.write_status()
                    self.drop_removed()
                    try:
                        await asyncio.wait_for(stop.wait(), 2)
                    except asyncio.TimeoutError:
                        pass
            finally:
                if self.relay:
                    self.relay.stop()
                await self._stop_runs()
                try:
                    (paths.config_dir() / "status.json").unlink()
                except OSError:
                    pass
                self.audit.log("server_stopped")
