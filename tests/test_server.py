"""End-to-end tests of the server over a real socket, including the attacks SECURITY.md lists."""

from __future__ import annotations

import asyncio
import json
import sys
import textwrap

import pytest
from nacl.public import PrivateKey
from websockets.asyncio.client import connect

from heyremote import paths
from heyremote.client import Client
from heyremote.config import load_settings
from heyremote.crypto import b64d, b64e, client_handshake
from heyremote.server import Server
from heyremote.store import PairingTicket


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
            assert {a["id"] for a in ready["actions"]} == {"hello", "echo", "slow"}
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


def test_heyagent_relay_forwards_allowed_commands_only(tmp_path):
    """A fake HeyAgent control socket: the relay attaches, forwards events, filters commands."""
    import socketserver
    import threading

    got: list[dict] = []

    class H(socketserver.StreamRequestHandler):
        def handle(self):
            first = json.loads(self.rfile.readline())
            assert first["token"] == "tok"
            self.wfile.write((json.dumps({"type": "hello", "version": "9", "state": "idle", "agents": []}) + "\n").encode())
            self.wfile.write((json.dumps({"type": "transcript", "role": "agent", "text": "hi"}) + "\n").encode())
            self.wfile.flush()
            for line in self.rfile:
                got.append(json.loads(line))

    ts = socketserver.ThreadingTCPServer(("127.0.0.1", 0), H)
    ts.daemon_threads = True
    threading.Thread(target=ts.serve_forever, daemon=True).start()
    ha = tmp_path / "ha"
    ha.mkdir(exist_ok=True)
    (ha / "control.json").write_text(json.dumps({"port": ts.server_address[1], "token": "tok"}))

    async def go():
        srv, stop, task = await start_server()
        try:
            c, _, _ = await pair(srv)
            await c.send({"op": "ha.watch", "on": True})
            seen = []
            for _ in range(20):
                m = await asyncio.wait_for(c.recv(), 5)
                seen.append(m["ev"].get("type"))
                if "transcript" in seen:
                    break
            assert "hello" in seen and "transcript" in seen
            await c.send({"op": "ha.cmd", "cmd": {"cmd": "approval_decide", "id": "a1", "decision": "allow"}})
            await c.send({"op": "ha.cmd", "cmd": {"cmd": "shutdown"}})
            await c.send({"op": "ha.cmd", "cmd": {"cmd": "approval_request", "id": "x"}})
            m = await asyncio.wait_for(c.recv(), 5)
            assert m["t"] == "error"
            await asyncio.sleep(0.3)
            assert got == [{"cmd": "approval_decide", "id": "a1", "decision": "allow"}]
        finally:
            stop.set()
            await task
            ts.shutdown()
    run(go())
