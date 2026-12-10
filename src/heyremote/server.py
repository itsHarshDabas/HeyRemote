"""The HeyRemote server: WebSocket on the LAN, every message end-to-end encrypted after a one-RTT
handshake (see crypto.py), then a small set of operations for paired phones."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import time
import uuid
from typing import Any

from nacl.exceptions import CryptoError
from websockets.asyncio.server import ServerConnection, serve
from websockets.exceptions import ConnectionClosed

from heyremote import PROTOCOL, __version__, paths
from heyremote.config import ActionStore, load_settings
from heyremote.crypto import Channel, HandshakeError, b64d, b64e, fingerprint, server_handshake
from heyremote.guard import Audit, Guard, ip_allowed
from heyremote.integrations.heyagent import HeyAgentRelay, clean_command
from heyremote.runner import run_action
from heyremote.store import Devices, PairingTicket, load_identity

log = logging.getLogger("heyremote")
HANDSHAKE_TIMEOUT = 10
MAX_HELLO = 512
MAX_PER_IP = 4


class Session:
    def __init__(self, server: "Server", ws: ServerConnection, ch: Channel, pub: str, name: str, ip: str) -> None:
        self.server, self.ws, self.ch, self.pub, self.name, self.ip = server, ws, ch, pub, name, ip
        self.id = uuid.uuid4().hex[:8]
        self.watch_heyagent = False
        self.runs: dict[str, asyncio.Event] = {}
        self._send_lock = asyncio.Lock()

    async def send(self, obj: dict[str, Any]) -> None:
        async with self._send_lock:  # the counter nonce needs messages sealed and sent in order
            frame = self.ch.seal(obj)
            await self.ws.send(frame)

    def send_soon(self, obj: dict[str, Any]) -> None:
        asyncio.ensure_future(self._send_quiet(obj))

    async def _send_quiet(self, obj: dict[str, Any]) -> None:
        try:
            await self.send(obj)
        except (ConnectionClosed, OSError):
            pass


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
        self.per_ip: dict[str, int] = {}
        self.loop: asyncio.AbstractEventLoop | None = None
        self.relay = HeyAgentRelay(self._relay_event) if self.cfg["heyagent"].get("enabled", True) else None
        self.started = time.time()
        self.port = int(s["port"])

    # ----------------------------------------------------------------- relay
    def _relay_event(self, ev: dict[str, Any]) -> None:
        loop = self.loop
        if loop is None:
            return
        loop.call_soon_threadsafe(self._fanout, ev)

    def _fanout(self, ev: dict[str, Any]) -> None:
        for sess in list(self.sessions.values()):
            if sess.watch_heyagent:
                sess.send_soon({"t": "ha", "ev": ev})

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
            except (HandshakeError, ValueError, json.JSONDecodeError, asyncio.TimeoutError, CryptoError) as e:
                blocked = self.guard.fail(ip)
                self.audit.log("handshake_failed", ip=ip, reason=str(e) or type(e).__name__, blocked=blocked)
                await ws.close(1008, "denied")
                return
            if sess is None:
                return
            self.sessions[sess.id] = sess
            self.audit.log("connected", device=sess.name, ip=ip)
            await sess.send(self.info(sess))
            async for frame in ws:
                if not isinstance(frame, bytes):
                    break
                try:
                    msg = sess.ch.open(frame)
                except (CryptoError, ValueError):
                    self.audit.log("bad_frame", device=sess.name, ip=ip)
                    break  # tampered, replayed or out of order: drop the whole session
                if isinstance(msg, dict):
                    await self.dispatch(sess, msg)
        except ConnectionClosed:
            pass
        finally:
            self.per_ip[ip] = self.per_ip.get(ip, 1) - 1
            if self.per_ip[ip] <= 0:
                self.per_ip.pop(ip, None)
            if sess:
                for ev in sess.runs.values():
                    ev.set()
                self.sessions.pop(sess.id, None)
                self._update_relay_want()
                self.audit.log("disconnected", device=sess.name, ip=ip)

    # -------------------------------------------------------------- dispatch
    def info(self, sess: Session) -> dict[str, Any]:
        acts = self.actions.refresh()
        return {
            "t": "ready", "name": self.cfg["server"]["name"], "version": __version__, "device": sess.name,
            "actions": [a.public() for a in acts.values()], "actions_error": self.actions.error,
            "heyagent": {**(self.relay.status() if self.relay else {"connected": False}),
                         "enabled": self.relay is not None,
                         "start_action": self.cfg["heyagent"].get("start_action"),
                         "stop_action": self.cfg["heyagent"].get("stop_action")},
        }

    async def dispatch(self, sess: Session, msg: dict[str, Any]) -> None:
        op = msg.get("op")
        rid = str(msg.get("rid") or "")[:40]
        if op == "ping":
            await sess.send({"t": "pong", "rid": rid})
        elif op == "info":
            await sess.send({**self.info(sess), "rid": rid})
        elif op == "run":
            await self.start_run(sess, msg, rid)
        elif op == "cancel":
            ev = sess.runs.get(rid)
            if ev:
                ev.set()
        elif op == "ha.watch":
            if not self.relay:
                await sess.send({"t": "error", "rid": rid, "message": "HeyAgent relay is turned off on the PC"})
                return
            sess.watch_heyagent = bool(msg.get("on", True))
            self._update_relay_want()
            if sess.watch_heyagent:
                await sess.send({"t": "ha", "ev": {"type": "relay", "connected": self.relay.connected}})
                if self.relay.hello:
                    await sess.send({"t": "ha", "ev": self.relay.hello})
                    for ev in list(self.relay.recent)[-80:]:
                        await sess.send({"t": "ha", "ev": {**ev, "replay": True}})
        elif op == "ha.cmd":
            if not self.relay:
                return
            try:
                cmd = clean_command(msg.get("cmd"))
            except ValueError as e:
                await sess.send({"t": "error", "rid": rid, "message": str(e)})
                return
            if cmd["cmd"] == "approval_decide":
                self.audit.log("heyagent_approval", device=sess.name, decision=cmd.get("decision"))
            ok = self.relay.send(cmd)
            if not ok:
                await sess.send({"t": "error", "rid": rid, "message": "HeyAgent is not running"})
        else:
            await sess.send({"t": "error", "rid": rid, "message": "unknown operation"})

    async def start_run(self, sess: Session, msg: dict[str, Any], rid: str) -> None:
        actions = self.actions.refresh()
        action = actions.get(str(msg.get("action", "")))
        if not action:
            await sess.send({"t": "run_exit", "rid": rid, "code": None, "how": "error",
                             "message": "That action is not in this PC's allowlist."})
            return
        try:
            argv = action.argv(msg.get("params"))
        except ValueError as e:
            await sess.send({"t": "run_exit", "rid": rid, "code": None, "how": "error", "message": str(e)})
            return
        if len(sess.runs) >= int(self.cfg["limits"]["concurrent_runs"]) or not self.guard.allow_run(sess.pub):
            self.audit.log("run_limited", device=sess.name, action=action.id)
            await sess.send({"t": "run_exit", "rid": rid, "code": None, "how": "error",
                             "message": "Too many runs right now. Try again in a minute."})
            return
        rid = rid or uuid.uuid4().hex[:8]
        cancel = asyncio.Event()
        sess.runs[rid] = cancel
        self.audit.log("run", device=sess.name, ip=sess.ip, action=action.id, argv=argv)
        await sess.send({"t": "run_start", "rid": rid, "action": action.id})

        async def out(text: str) -> None:
            await sess._send_quiet({"t": "run_out", "rid": rid, "text": text})

        async def go() -> None:
            started = time.monotonic()
            try:
                code, how = await run_action(action, argv, out, cancel)
            except Exception as e:  # never let one run take the server down
                code, how = None, "error"
                await out(f"{type(e).__name__}: {e}\n")
            finally:
                sess.runs.pop(rid, None)
            self.audit.log("run_done", device=sess.name, action=action.id, code=code, how=how,
                           seconds=round(time.monotonic() - started, 1))
            await sess._send_quiet({"t": "run_exit", "rid": rid, "code": code, "how": how})

        asyncio.ensure_future(go())

    # ------------------------------------------------------------------ run
    def write_status(self) -> None:
        status = {
            "pid": os.getpid(), "version": __version__, "port": self.port, "started": self.started,
            "updated": time.time(),
            "sessions": [{"device": s.name, "ip": s.ip, "heyagent": s.watch_heyagent} for s in self.sessions.values()],
            "blocked": self.guard.blocked_list(),
            "heyagent": self.relay.status() if self.relay else None,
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
                    try:
                        await asyncio.wait_for(stop.wait(), 3)
                    except asyncio.TimeoutError:
                        pass
            finally:
                if self.relay:
                    self.relay.stop()
                try:
                    (paths.config_dir() / "status.json").unlink()
                except OSError:
                    pass
                self.audit.log("server_stopped")
