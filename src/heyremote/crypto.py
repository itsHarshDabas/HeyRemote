"""The HeyRemote secure channel.

Every byte between the phone and the PC after the first hello is encrypted and authenticated.

Keys
  * The PC has a long-term X25519 identity key. Its public half reaches the phone only through
    the pairing QR code, so the phone always knows exactly which PC it is talking to.
  * Each phone makes its own X25519 key on first launch and never sends the private half anywhere.
    The PC keeps the public halves of paired phones in devices.json.

Handshake (one round trip, like Noise KK; pairing adds the QR secret like Noise KKpsk)
  phone -> PC   hello: mode, phone static public key, phone ephemeral public key
  PC -> phone   welcome: PC ephemeral public key
  both          K = SHA-512(label | mode | psk | transcript | ee | es | se | ss)
  The four Diffie-Hellman results mix both long-term keys and both one-off keys, so only the two
  paired devices can compute K (mutual authentication), and recording the traffic and stealing a
  key later still does not decrypt it (forward secrecy). The first encrypted message from each
  side proves it got the same K.

Messages
  XSalsa20-Poly1305 (NaCl secretbox), one key per direction. The nonce is a counter that must go up
  by exactly one per message, so a replayed, dropped, reordered or altered message ends the session.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
from dataclasses import dataclass
from typing import Any

from nacl.bindings import crypto_scalarmult
from nacl.exceptions import CryptoError
from nacl.public import PrivateKey
from nacl.secret import SecretBox

LABEL = b"HeyRemote v1"
KEY_LEN = 32


class HandshakeError(Exception):
    pass


def b64e(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def b64d(s: str) -> bytes:
    if not isinstance(s, str) or len(s) > 200:
        raise ValueError("bad base64")
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def dh(sk: bytes, pk: bytes) -> bytes:
    if len(pk) != KEY_LEN:
        raise HandshakeError("bad public key")
    try:
        out = crypto_scalarmult(sk, pk)
    except Exception as e:  # libsodium refuses low-order points
        raise HandshakeError("bad public key") from e
    if not any(out):
        raise HandshakeError("bad public key")
    return out


def derive(mode: str, psk: bytes, c_static: bytes, s_static: bytes, c_eph: bytes, s_eph: bytes,
           ee: bytes, es: bytes, se: bytes, ss: bytes) -> tuple[bytes, bytes]:
    """Returns (phone->PC key, PC->phone key)."""
    h = hashlib.sha512()
    for part in (LABEL, mode.encode(), psk, c_static, s_static, c_eph, s_eph, ee, es, se, ss):
        h.update(len(part).to_bytes(2, "big"))
        h.update(part)
    k = h.digest()
    return k[:32], k[32:]


def new_identity() -> PrivateKey:
    return PrivateKey.generate()


def server_handshake(identity: PrivateKey, c_static: bytes, c_eph: bytes, mode: str, psk: bytes = b"",
                     ) -> tuple[bytes, "Channel"]:
    """PC side. Returns (our ephemeral public key to send, channel)."""
    eph = PrivateKey.generate()
    s_static = bytes(identity.public_key)
    s_eph = bytes(eph.public_key)
    ee = dh(bytes(eph), c_eph)
    es = dh(bytes(identity), c_eph)        # phone ephemeral x PC static
    se = dh(bytes(eph), c_static)          # phone static x PC ephemeral
    ss = dh(bytes(identity), c_static)
    c2s, s2c = derive(mode, psk, c_static, s_static, c_eph, s_eph, ee, es, se, ss)
    return s_eph, Channel(send_key=s2c, recv_key=c2s)


def client_handshake(c_static: PrivateKey, c_eph: PrivateKey, s_static: bytes, s_eph: bytes, mode: str,
                     psk: bytes = b"") -> "Channel":
    """Phone side (used by tests and the Python client; the app has the same code in TypeScript)."""
    ee = dh(bytes(c_eph), s_eph)
    es = dh(bytes(c_eph), s_static)
    se = dh(bytes(c_static), s_eph)
    ss = dh(bytes(c_static), s_static)
    c2s, s2c = derive(mode, psk, bytes(c_static.public_key), s_static, bytes(c_eph.public_key), s_eph,
                      ee, es, se, ss)
    return Channel(send_key=c2s, recv_key=s2c)


@dataclass
class Channel:
    send_key: bytes
    recv_key: bytes
    send_n: int = 0
    recv_n: int = 0

    def __post_init__(self) -> None:
        self._send = SecretBox(self.send_key)
        self._recv = SecretBox(self.recv_key)

    @staticmethod
    def _nonce(n: int) -> bytes:
        return n.to_bytes(24, "big")

    def seal(self, obj: Any) -> bytes:
        self.send_n += 1
        data = json.dumps(obj, separators=(",", ":"), default=str).encode()
        return self.send_n.to_bytes(8, "big") + self._send.encrypt(data, self._nonce(self.send_n)).ciphertext

    def open(self, frame: bytes) -> Any:
        if not isinstance(frame, (bytes, bytearray)) or len(frame) < 8 + 16:
            raise CryptoError("short frame")
        n = int.from_bytes(frame[:8], "big")
        if n != self.recv_n + 1:
            raise CryptoError("out of order")
        data = self._recv.decrypt(bytes(frame[8:]), self._nonce(n))
        self.recv_n = n
        return json.loads(data.decode())


def random_secret(n: int = 16) -> bytes:
    return os.urandom(n)


def same(a: bytes, b: bytes) -> bool:
    return hmac.compare_digest(a, b)


def fingerprint(pub: bytes) -> str:
    """Short, human-checkable id for a key: 4 groups of 4 hex digits."""
    d = hashlib.sha256(pub).hexdigest()[:16].upper()
    return "-".join(d[i:i + 4] for i in range(0, 16, 4))
