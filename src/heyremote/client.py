"""A small Python client for the HeyRemote protocol (tests, scripts, `heyremote doctor`).

The phone app has the same handshake in TypeScript (app/src/protocol.ts)."""

from __future__ import annotations

import json
from typing import Any

from nacl.public import PrivateKey
from websockets.asyncio.client import connect

from heyremote import PROTOCOL
from heyremote.crypto import Channel, b64d, b64e, client_handshake


class Client:
    def __init__(self, url: str, server_pub: bytes, key: PrivateKey) -> None:
        self.url, self.server_pub, self.key = url, server_pub, key
        self.ws: Any = None
        self.ch: Channel | None = None

    async def connect(self, mode: str = "session", psk: bytes = b"", name: str = "Test phone") -> dict[str, Any]:
        self.ws = await connect(self.url, max_size=8 * 1024 * 1024, open_timeout=5)
        eph = PrivateKey.generate()
        await self.ws.send(json.dumps({"t": "hello", "v": PROTOCOL, "mode": mode,
                                       "cs": b64e(bytes(self.key.public_key)), "ce": b64e(bytes(eph.public_key))}))
        welcome = json.loads(await self.ws.recv())
        self.ch = client_handshake(self.key, eph, self.server_pub, b64d(welcome["se"]), mode, psk)
        await self.ws.send(self.ch.seal({"t": "auth", "name": name}))
        return await self.recv()

    async def send(self, obj: dict[str, Any]) -> None:
        assert self.ch
        await self.ws.send(self.ch.seal(obj))

    async def recv(self) -> dict[str, Any]:
        assert self.ch
        return self.ch.open(await self.ws.recv())

    async def close(self) -> None:
        if self.ws:
            await self.ws.close()
