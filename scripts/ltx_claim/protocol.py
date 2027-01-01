"""LTX 原站加密传输协议客户端（复刻自 functions/_lib/orig_api.js）。

握手：
  POST /api/crypto/session  {v:1, publicKey:<65字节未压缩P-256公钥 b64u>}
  → {v:1, sid, publicKey:<server pub b64u>, salt:<b64u>, expiresAt, capabilities}

之后每个 /api/* 请求：
  Header: X-LTX-Session: <sid>
          X-LTX-Request: <随机16字节 b64u>
          X-LTX-Accept-Format: json
  Body（POST）：JSON 明文（请求体不加密，只加密响应）

响应：application/vnd.ltx.encrypted+json
  {v:1, sid, rid, encoding:'identity', iv:<b64u 12字节>, body:<b64u AES-GCM密文>}
  AES-256-GCM key 由 ECDH(serverPub, clientPriv) 的 shared bits
               + HKDF-SHA256(salt, info='ltx-api-response-v1:{sid}') 派生
  AAD = JSON.stringify(['ltx-api-response-v1', sid, rid, METHOD, path, status, 'identity'])
"""

from __future__ import annotations

import base64
import gzip
import json
import os
from dataclasses import dataclass

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

PROTOCOL = "ltx-api-response-v1"

# 原站公钥（复刻自 orig_api.js SERVER_PUBLIC_B64）
SERVER_PUBLIC_B64 = (
    "BEa4i7JW8fd20e7E5Olxc4uQ3nvyEnP8uG_nlJS7qGv2j2NrQ3DFUUySA7QRqtpEjjYzAa5AdReZUIcmdzHGjDk"
)


def b64u_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def b64u_decode(s: str) -> bytes:
    pad = "=" * ((4 - len(s) % 4) % 4)
    return base64.urlsafe_b64decode(s + pad)


@dataclass
class CryptoSession:
    sid: str
    aes_key: bytes  # 32 bytes
    expires_at: int  # epoch ms


class LtxCryptoClient:
    """与原站完成 ECDH 握手并能加解密响应 envelope 的客户端。"""

    def __init__(self, origin: str):
        self.origin = origin.rstrip("/")
        self._privkey = ec.generate_private_key(ec.SECP256R1())
        self._session: CryptoSession | None = None

    # ---- 握手 ---------------------------------------------------------------

    def _client_public_uncompressed(self) -> bytes:
        raw = self._privkey.public_key().public_bytes(
            encoding=serialization.Encoding.X962,
            format=serialization.PublicFormat.UncompressedPoint,
        )
        assert len(raw) == 65, f"expect 65-byte uncompressed pub, got {len(raw)}"
        return raw

    def handshake_payload(self) -> dict:
        """构造握手请求 body（发往 /api/crypto/session）。"""
        return {"v": 1, "publicKey": b64u_encode(self._client_public_uncompressed())}

    def derive_session(self, handshake_resp: dict) -> CryptoSession:
        """用握手响应派生 AES key。"""
        sid = handshake_resp["sid"]
        salt = b64u_decode(handshake_resp["salt"])
        server_pub_bytes = b64u_decode(handshake_resp["publicKey"])
        server_pub = ec.EllipticCurvePublicKey.from_encoded_point(
            ec.SECP256R1(), server_pub_bytes
        )
        shared = self._privkey.exchange(ec.ECDH(), server_pub)
        hkdf = HKDF(
            algorithm=hashes.SHA256(),
            length=32,
            salt=salt,
            info=f"{PROTOCOL}:{sid}".encode("utf-8"),
        )
        key = hkdf.derive(shared)
        self._session = CryptoSession(
            sid=sid,
            aes_key=key,
            expires_at=int(handshake_resp.get("expiresAt", 0)),
        )
        return self._session

    # ---- 加密 envelope 解密 -------------------------------------------------

    def decrypt_response(self, envelope: dict, method: str, path_with_search: str, rid: str, status: int):
        """解密响应 envelope → 原始 JSON payload。支持 identity 与 gzip 两种 encoding。"""
        iv = b64u_decode(envelope["iv"])
        body_ct = b64u_decode(envelope["body"])
        encoding = envelope.get("encoding", "identity")
        aad = json.dumps(
            [PROTOCOL, self._session.sid, rid, method.upper(), path_with_search, status, encoding],
            separators=(",", ":"),
        ).encode("utf-8")
        aes = AESGCM(self._session.aes_key)
        plain = aes.decrypt(iv, body_ct, aad)
        if encoding == "gzip":
            plain = gzip.decompress(plain)
        return json.loads(plain.decode("utf-8"))

    # ---- 请求头 -------------------------------------------------------------

    def request_headers(self, rid: str, extra: dict | None = None) -> dict:
        h = {
            "X-LTX-Session": self._session.sid,
            "X-LTX-Request": rid,
            "X-LTX-Accept-Format": "json",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        if extra:
            h.update(extra)
        return h


def random_rid() -> str:
    return b64u_encode(os.urandom(16))
