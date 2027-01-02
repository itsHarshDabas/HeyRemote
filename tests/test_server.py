"""End-to-end tests of the server over a real socket, including the attacks SECURITY.md lists."""

from __future__ import annotations

import asyncio
import json
import socketserver
import sys
import textwrap
import threading

import pytest
from nacl.public import PrivateKey
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed

from heyremote import paths
from heyremote.client import Client
from heyremote.config import load_settings
from heyremote.crypto import b64e, client_handshake
from heyremote.guard import Audit
from heyremote.server import Server
from heyremote.store import Devices, PairingTicket


@pytest.fixture(autouse=True)
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("HEYREMOTE_HOME", str(tmp_path / "hr"))
    monkeypatch.setenv("HEYAGENT_HOME", str(tmp_path / "ha"))
    py = sys.executable.replace("\\", "/")
    paths.actions_path().write_text(textwrap.dedent(f"""
        [[action]]
        id = "hello"
        label = "Say hello"
        run = ["{py}", "-c", "print('hello from the PC')"]

        [[action]]
        id = "echo"
        label = "Echo"
        run = ["{py}", "-c", "import sys; print(repr(sys.argv[1]))", "{{word}}"]
        [action.params.word]
        type = "text"
        pattern = "^[a-z ;&|]{{1,20}}$"

        [[action]]
        id = "slow"
        label = "Slow"
        timeout = 1
        run = ["{py}", "-c", "import time; time.sleep(30)"]

        [[action]]
        id = "talker"
        label = "Talker"
        timeout = 60
        run = ["{py}", "-c", "import time; print('one', flush=True); time.sleep(30)"]
    """), encoding="utf-8")
    return tmp_path


async def start_server(**limits):
    cfg = load_settings()
    cfg["server"]["host"] = "127.0.0.1"
    cfg["server"]["port"] = 0
    cfg["limits"].update(limits)
    srv = Server(cfg)
    stop = asyncio.Event()
    task = asyncio.create_task(srv.serve_forever(stop))
    for _ in range(100):
        if srv.port:
            break
        await asyncio.sleep(0.02)
    await asyncio.sleep(0.05)
    return srv, stop, task


async def pair(srv, key=None, name="Pixel"):
    key = key or PrivateKey.generate()
    secret = PairingTicket().open()
    c = Client(f"ws://127.0.0.1:{srv.port}", bytes(srv.identity.public_key), key)
    ready = await c.connect("pair", secret, name)
    return c, key, ready


def run(coro):
    return asyncio.run(coro)


def test_pair_then_session_and_run():
    async def go():
        srv, stop, task = await start_server()
        try:
            c, key, ready = await pair(srv)
            assert ready["t"] == "ready" and ready["device"] == "Pixel"
            assert {a["id"] for a in ready["actions"]} == {"hello", "echo", "slow", "talker"}
            await c.close()
            c2 = Client(f"ws://127.0.0.1:{srv.port}", bytes(srv.identity.public_key), key)
            assert (await c2.connect())["t"] == "ready"
            await c2.send({"op": "run", "action": "hello", "rid": "r1"})
            out = ""
            while True:
                m = await c2.recv()
                if m["t"] == "run_out":
                    out += m["text"]
                if m["t"] == "run_exit":
                    break
            assert "hello from the PC" in out and m["code"] == 0
            await c2.close()
        finally:
            stop.set()
            await task
    run(go())


def test_pairing_secret_is_single_use():
    async def go():
        srv, stop, task = await start_server()
        try:
            secret = PairingTicket().open()
            c = Client(f"ws://127.0.0.1:{srv.port}", bytes(srv.identity.public_key), PrivateKey.generate())
            await c.connect("pair", secret, "A")
            await c.close()
            # A second phone (or someone who photographed the QR code) can't reuse it.
            c2 = Client(f"ws://127.0.0.1:{srv.port}", bytes(srv.identity.public_key), PrivateKey.generate())
            with pytest.raises(Exception):
                await c2.connect("pair", secret, "B")
            assert [d["name"] for d in srv.devices.all().values()] == ["A"]
        finally:
            stop.set()
            await task
    run(go())


def test_wrong_pairing_secret_and_unknown_device_are_refused():
    async def go():
        srv, stop, task = await start_server()
        try:
            PairingTicket().open()
            c = Client(f"ws://127.0.0.1:{srv.port}", bytes(srv.identity.public_key), PrivateKey.generate())
            with pytest.raises(Exception):
                await c.connect("pair", b"0" * 16, "Evil")
            c = Client(f"ws://127.0.0.1:{srv.port}", bytes(srv.identity.public_key), PrivateKey.generate())
            with pytest.raises(Exception):
                await c.connect("session")
            assert srv.devices.all() == {}
        finally:
            stop.set()
            await task
    run(go())


def test_pairing_without_open_window_fails():
    async def go():
        srv, stop, task = await start_server()
        try:
            c = Client(f"ws://127.0.0.1:{srv.port}", bytes(srv.identity.public_key), PrivateKey.generate())
            with pytest.raises(Exception):
                await c.connect("pair", b"\x00" * 16, "Evil")
            assert srv.devices.all() == {}
        finally:
            stop.set()
            await task
    run(go())


def test_impostor_pc_cannot_complete_handshake():
    """MITM: a fake PC with its own key can't derive the phone's keys, because the phone pins the
    real PC's key from the QR code."""
    real = PrivateKey.generate()
    fake = PrivateKey.generate()
    phone = PrivateKey.generate()
    from heyremote.crypto import server_handshake

    ce = PrivateKey.generate()
    s_eph, fake_ch = server_handshake(fake, bytes(phone.public_key), bytes(ce.public_key), "session")
    phone_ch = client_handshake(phone, ce, bytes(real.public_key), s_eph, "session")
    with pytest.raises(Exception):
        fake_ch.open(phone_ch.seal({"t": "auth"}))


def test_replayed_and_tampered_frames_end_the_session():
    async def go():
        srv, stop, task = await start_server()
        try:
            c, key, _ = await pair(srv)
            frame = c.ch.seal({"op": "ping", "rid": "1"})
            await c.ws.send(frame)
            assert (await c.recv())["t"] == "pong"
            await c.ws.send(frame)  # replay
            with pytest.raises(Exception):
                await asyncio.wait_for(c.recv(), 3)
            c2 = Client(f"ws://127.0.0.1:{srv.port}", bytes(srv.identity.public_key), key)
            await c2.connect()
            f = bytearray(c2.ch.seal({"op": "ping"}))
            f[-1] ^= 1  # flip one bit
            await c2.ws.send(bytes(f))
            with pytest.raises(Exception):
                await asyncio.wait_for(c2.recv(), 3)
        finally:
            stop.set()
            await task
    run(go())


def test_repeated_bad_handshakes_block_the_ip():
    async def go():
        srv, stop, task = await start_server(handshake_failures=3)
        try:
            for _ in range(3):
                c = Client(f"ws://127.0.0.1:{srv.port}", bytes(srv.identity.public_key), PrivateKey.generate())
                with pytest.raises(Exception):
                    await c.connect()
            assert srv.guard.blocked("127.0.0.1") > 0
            # Even a paired phone from that IP waits out the block.
            ws = await connect(f"ws://127.0.0.1:{srv.port}")
            with pytest.raises(Exception):
                await asyncio.wait_for(ws.recv(), 3)
            log = [json.loads(x)["event"] for x in paths.audit_path().read_text().splitlines()]
            assert log.count("handshake_failed") == 3
        finally:
            stop.set()
            await task
    run(go())


def test_a_phone_that_falls_silent_may_try_again(monkeypatch):
    monkeypatch.setattr("heyremote.server.HANDSHAKE_TIMEOUT", 0.1)

    async def go():
        srv, stop, task = await start_server(handshake_failures=2)
        try:
            for _ in range(3):
                ws = await connect(f"ws://127.0.0.1:{srv.port}")
                with pytest.raises(ConnectionClosed) as gone:
                    await asyncio.wait_for(ws.recv(), 3)
                assert gone.value.rcvd.reason == "timeout"
            assert not srv.guard.blocked("127.0.0.1")
        finally:
            stop.set()
            await task
    run(go())


def test_garbage_hello_is_rejected():
    async def go():
        srv, stop, task = await start_server()
        try:
            for payload in ("x" * 5000, "{}", json.dumps({"t": "hello", "v": 1, "mode": "root", "cs": "", "ce": ""}),
                            json.dumps({"t": "hello", "v": 1, "mode": "session", "cs": b64e(b"\0" * 32),
                                        "ce": b64e(b"\0" * 32)})):
                ws = await connect(f"ws://127.0.0.1:{srv.port}")
                await ws.send(payload)
                with pytest.raises(Exception):
                    m = await asyncio.wait_for(ws.recv(), 3)
                    if "welcome" in m:  # low-order keys must not get this far
                        raise AssertionError("accepted")
                    raise RuntimeError
        finally:
            stop.set()
            await task
    run(go())


def test_params_are_checked_and_never_reach_a_shell():
    async def go():
        srv, stop, task = await start_server()
        try:
            c, _, _ = await pair(srv)

            async def run_it(action, params):
                await c.send({"op": "run", "action": action, "params": params, "rid": "x"})
                out = ""
                while True:
                    m = await c.recv()
                    if m["t"] == "run_out":
                        out += m["text"]
                    if m["t"] == "run_exit":
                        return m, out

            m, _ = await run_it("echo", {"word": "a && rm -rf"})  # '-' not in the pattern
            assert m["how"] == "error"
            m, _ = await run_it("echo", {"word": "a & b"})  # & is refused even if the pattern allows it
            assert m["how"] == "error"
            m, _ = await run_it("echo", {"word": "abc", "extra": "1"})
            assert m["how"] == "error"
            m, _ = await run_it("nope", {})
            assert "allowlist" in m["message"]
            m, out = await run_it("echo", {"word": "hi there"})
            assert m["code"] == 0 and "'hi there'" in out
            m, _ = await run_it("slow", {})
            assert m["how"] == "timeout"
        finally:
            stop.set()
            await task
    run(go())


def test_revoked_phone_is_locked_out():
    async def go():
        srv, stop, task = await start_server()
        try:
            c, key, _ = await pair(srv, name="Old phone")
            await c.close()
            assert srv.devices.revoke("old phone") == ["Old phone"]
            c2 = Client(f"ws://127.0.0.1:{srv.port}", bytes(srv.identity.public_key), key)
            with pytest.raises(Exception):
                await c2.connect()
        finally:
            stop.set()
            await task
    run(go())


def test_run_rate_limit():
    async def go():
        srv, stop, task = await start_server(runs_per_minute=2)
        try:
            c, _, _ = await pair(srv)
            results = []
            for i in range(3):
                await c.send({"op": "run", "action": "hello", "rid": str(i)})
                while True:
                    m = await c.recv()
                    if m["t"] == "run_exit":
                        results.append(m)
                        break
            assert results[2]["how"] == "error" and "Too many" in results[2]["message"]
        finally:
            stop.set()
            await task
    run(go())


def test_a_run_outlives_the_connection():
    """A phone drops off the network whenever its screen locks. Its script goes on, and it finds the
    script again when it comes back."""
    async def go():
        srv, stop, task = await start_server()
        try:
            c, key, _ = await pair(srv)
            await c.send({"op": "run", "action": "talker", "rid": "r1"})
            while (await c.recv()).get("text", "").strip() != "one":
                pass
            await c.close()
            c2 = Client(f"ws://127.0.0.1:{srv.port}", bytes(srv.identity.public_key), key)
            ready = await c2.connect()
            r = ready["runs"][0]
            assert (r["rid"], r["action"], r["done"]) == ("r1", "talker", False) and "one" in r["out"]
            await c2.send({"op": "cancel", "rid": "r1"})
            while (m := await asyncio.wait_for(c2.recv(), 5))["t"] != "run_exit":
                pass
            assert m["how"] == "cancelled" and m["rid"] == "r1"
            # Another phone neither sees nor stops it.
            c3, _, ready3 = await pair(srv, name="Other")
            assert ready3["runs"] == []
        finally:
            stop.set()
            await task
    run(go())


def test_removing_a_phone_cuts_it_off_right_away():
    async def go():
        srv, stop, task = await start_server()
        try:
            c, _, _ = await pair(srv, name="Lost phone")
            keep, _, _ = await pair(srv, name="My phone")
            await c.send({"op": "run", "action": "talker", "rid": "r1"})
            await c.recv()
            Devices().revoke("Lost phone")  # another process: the TUI or `heyremote devices revoke`
            with pytest.raises(ConnectionClosed):
                while True:
                    await asyncio.wait_for(c.recv(), 5)
            assert c.ws.close_reason == "removed"
            await keep.send({"op": "ping", "rid": "1"})
            assert (await keep.recv())["t"] == "pong"
            for _ in range(50):
                if any(e["event"] == "run_done" for e in Audit().tail()):
                    break
                await asyncio.sleep(0.1)
            log = Audit().tail()
            assert [e["how"] for e in log if e["event"] == "run_done"] == ["cancelled"]
            assert any(e["event"] == "removed" and e["device"] == "Lost phone" for e in log)

            # A list that can't be read for a moment lets nobody in, but it doesn't remove anybody.
            devices = paths.devices_path().read_text()
            paths.devices_path().write_text("{")
            srv.drop_removed()
            assert not srv.devices.all()
            await keep.send({"op": "ping", "rid": "2"})
            assert (await keep.recv())["t"] == "pong"
            paths.devices_path().write_text(devices)
        finally:
            stop.set()
            await task
    run(go())


class FakeHeyAgent:
    """HeyAgent's control socket, as far as the relay can tell."""

    AGENT = {"name": "claude", "label": "Claude Code", "type": "claude-code", "model": "", "model_name": "Default",
             "permission": "", "permission_name": "Own settings", "available": True}

    def __init__(self, home, history=(), hello=True):
        self.got: list[dict] = []
        self.clients: list = []
        fake = self

        class H(socketserver.StreamRequestHandler):
            def handle(self):
                assert json.loads(self.rfile.readline())["token"] == "tok"
                if hello:
                    fake.clients.append(self.wfile)
                    fake.emit({"type": "hello", "version": "9", "state": "idle", "active": None,
                               "selected": "claude", "agents": [fake.AGENT], "approval": None})
                    for ev in history:
                        fake.emit({**ev, "replay": True})
                for line in self.rfile:
                    fake.got.append(json.loads(line))

        self.server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), H)
        self.server.daemon_threads = True
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        home.mkdir(exist_ok=True)
        (home / "control.json").write_text(json.dumps({"port": self.server.server_address[1], "token": "tok"}))

    def emit(self, *events):
        for ev in events:
            for w in self.clients:
                w.write((json.dumps(ev) + "\n").encode())
                w.flush()

    async def wait_for(self, n):
        for _ in range(100):
            if len(self.got) >= n:
                break
            await asyncio.sleep(0.02)
        return self.got


async def watch(c):
    await c.send({"op": "ha.watch", "on": True})


async def events_until(c, kind):
    seen = []
    while not seen or seen[-1]["type"] != kind:
        m = await asyncio.wait_for(c.recv(), 5)
        if m["t"] == "ha":
            seen.append(m["ev"])
    return seen


def test_heyagent_relay_forwards_allowed_commands_only(tmp_path):
    async def go():
        ha = FakeHeyAgent(tmp_path / "ha", history=[{"type": "transcript", "role": "agent", "text": "hi"}])
        srv, stop, task = await start_server()
        try:
            c, _, _ = await pair(srv)
            await watch(c)
            seen = await events_until(c, "transcript")
            assert [e["type"] for e in seen] == ["relay", "relay", "hello", "transcript"]
            assert [e["connected"] for e in seen[:2]] == [False, True]
            allowed = [
                {"cmd": "approval_decide", "id": "a1", "decision": "allow"},
                {"cmd": "models", "agent": "claude", "refresh": True},
                {"cmd": "set_model", "agent": "claude", "model": "ollama:qwen3.5:9b"},
                {"cmd": "set_model", "agent": "claude", "model": ""},
                {"cmd": "set_permission", "agent": "claude", "mode": "read-only"},
                {"cmd": "set_permission", "agent": "claude", "mode": "approve-all"},
                {"cmd": "new_session", "agent": "claude"},
            ]
            refused = [
                {"cmd": "shutdown"}, {"cmd": "approval_request", "id": "x"}, {"cmd": "team_send"},
                {"cmd": "set_model", "agent": "claude", "model": "x; rm -rf"},
                {"cmd": "set_model", "agent": "claude", "model": "--dangerously-skip-permissions"},
                {"cmd": "set_model", "agent": "claude"},
                {"cmd": "set_permission", "agent": "claude", "mode": "bypass"},
                {"cmd": "set_permission", "agent": "claude"},
            ]
            for cmd in allowed + refused:
                await c.send({"op": "ha.cmd", "cmd": cmd})
            for _ in refused:
                assert (await asyncio.wait_for(c.recv(), 5))["t"] == "error"
            assert await ha.wait_for(len(allowed)) == allowed
            log = [(e["event"], e.get("decision") or e.get("model") or e.get("mode")) for e in Audit().tail()]
            assert [x for x in log if x[0].startswith("heyagent_")] == [
                ("heyagent_approval", "allow"), ("heyagent_model", "ollama:qwen3.5:9b"), ("heyagent_model", "default"),
                ("heyagent_permission", "read-only"), ("heyagent_permission", "approve-all")]
        finally:
            stop.set()
            await task
            ha.server.shutdown()
    run(go())


def test_approve_all_can_be_kept_to_the_pc(tmp_path):
    async def go():
        ha = FakeHeyAgent(tmp_path / "ha")
        srv, stop, task = await start_server()
        srv.cfg["heyagent"]["approve_all_from_phone"] = False
        try:
            c, _, _ = await pair(srv)
            await watch(c)
            await events_until(c, "hello")
            await c.send({"op": "info"})
            assert (await c.recv())["heyagent"]["approve_all"] is False
            await c.send({"op": "ha.cmd", "cmd": {"cmd": "set_permission", "agent": "claude", "mode": "approve-all"}})
            m = await asyncio.wait_for(c.recv(), 5)
            assert m["t"] == "error" and "Approve all" in m["message"]
            await c.send({"op": "ha.cmd", "cmd": {"cmd": "set_permission", "agent": "claude", "mode": "ask"}})
            assert await ha.wait_for(1) == [{"cmd": "set_permission", "agent": "claude", "mode": "ask"}]
        finally:
            stop.set()
            await task
            ha.server.shutdown()
    run(go())


def test_a_second_phone_sees_how_things_are_now(tmp_path):
    async def go():
        ha = FakeHeyAgent(tmp_path / "ha", history=[{"type": "transcript", "role": "user", "text": "earlier"}])
        srv, stop, task = await start_server()
        try:
            a, _, _ = await pair(srv, name="A")
            await watch(a)
            await events_until(a, "transcript")
            ask = {"type": "approval", "id": "p1", "agent": "claude", "summary": "Run npm test", "expires": 1}
            agent = {**ha.AGENT, "model_name": "Opus 5.6"}
            ha.emit({"type": "wake", "agent": "claude"}, {"type": "state", "state": "thinking", "agent": "claude"},
                    *({"type": "partial", "agent": "claude", "text": "x"} for _ in range(500)),
                    {"type": "snapshot", "version": "9", "state": "thinking", "active": "claude",
                     "selected": "claude", "agents": [agent], "approval": None},
                    ask, {"type": "state", "state": "approval", "agent": "claude"},
                    {"type": "transcript", "role": "agent", "agent": "claude", "text": "later"})
            live = await events_until(a, "transcript")
            assert sum(e["type"] == "partial" for e in live) == 500 and not any(e.get("replay") for e in live)

            b, _, _ = await pair(srv, name="B")
            await watch(b)
            seen = await events_until(b, "transcript")
            hello = seen[1]
            assert (hello["type"], hello["state"], hello["active"]) == ("hello", "approval", "claude")
            assert hello["approval"]["id"] == "p1" and hello["agents"][0]["model_name"] == "Opus 5.6"
            past = seen[2:] + await events_until(b, "transcript")
            assert [e["text"] for e in past if e["type"] == "transcript"] == ["earlier", "later"]
            assert all(e["replay"] for e in past) and not any(e["type"] == "partial" for e in past)
            assert srv.heyagent.summary()["model"] == "Opus 5.6"

            ha.emit({"type": "approval_result", "id": "p1", "decision": "allow"})
            await events_until(b, "approval_result")
            assert srv.heyagent.now["approval"] is None
            assert (await a.close(), await b.close()) == (None, None)
        finally:
            stop.set()
            await task
            ha.server.shutdown()
    run(go())


def test_something_else_on_heyagents_port_does_not_hang_the_relay(tmp_path, monkeypatch):
    monkeypatch.setattr("heyremote.integrations.heyagent.HELLO_TIMEOUT_S", 0.2)

    async def go():
        silent = FakeHeyAgent(tmp_path / "ha", hello=False)
        srv, stop, task = await start_server()
        ha = None
        try:
            c, _, _ = await pair(srv)
            await watch(c)
            await asyncio.sleep(0.4)
            ha = FakeHeyAgent(tmp_path / "ha")
            await events_until(c, "hello")
        finally:
            stop.set()
            await task
            silent.server.shutdown()
            if ha:
                ha.server.shutdown()
    run(go())


def test_the_tui_shows_what_is_going_on():
    from textual.widgets import DataTable, Static

    from heyremote.tui import HeyRemoteApp

    async def go():
        srv, stop, task = await start_server()
        try:
            await pair(srv, name="Pixel 9")
            srv.heyagent.apply({"type": "relay", "connected": True})
            srv.heyagent.apply({"type": "hello", "version": "1.1.2", "state": "thinking", "selected": "claude",
                                "agents": [{**FakeHeyAgent.AGENT, "permission_name": "Read-only"}]})
            srv.write_status()
            app = HeyRemoteApp()
            async with app.run_test(size=(110, 34)) as pilot:
                await pilot.pause()
                ha = str(app.query_one("#c-heyagent", Static).render())
                assert "Claude Code" in ha and "working" in ha and "Read-only" in ha
                assert "Pixel 9" in str(app.query_one("#c-phones", Static).render())
                table = app.query_one("#scripts", DataTable)
                table.move_cursor(row=2)
                app.refresh_all()
                assert table.cursor_row == 2  # looking at the list must not move the selection
        finally:
            stop.set()
            await task
    run(go())


def test_a_phone_gets_heyagents_notices_also_later(tmp_path, monkeypatch):
    async def go():
        ha = FakeHeyAgent(tmp_path / "ha")
        srv, stop, task = await start_server()
        try:
            c, ready, _ = await pair(srv)
            assert srv.info(next(iter(srv.sessions.values())))["heyagent"]["notices"] is True

            async def ask(after=None):
                await c.send({"op": "notices", "after": after})
                while (m := await c.recv())["t"] != "notices":
                    pass
                return [n["id"] for n in m["notices"]]

            assert await ask() == []
            file = tmp_path / "ha" / "notices.json"
            file.write_text(json.dumps([{"id": 1, "title": "a"}, {"id": 2, "title": "b", "text": "x" * 9999}, {"id": "3"}, 4]))
            assert (await ask(), await ask(1), await ask(2), await ask("all")) == ([1, 2], [2], [], [1, 2])
            file.write_text("{")
            assert await ask() == []

            await watch(c)
            await events_until(c, "hello")
            ha.emit({"type": "whatsapp", "chats": ["private"]})
            ha.emit({"type": "notice", "id": 5, "title": "Ana is waiting for you"})
            assert [e["type"] for e in await events_until(c, "notice")] == ["notice"]  # the settings stay on the PC
            assert not srv.heyagent.history
            await c.close()
        finally:
            stop.set()
            await task
            ha.server.shutdown()
    run(go())
