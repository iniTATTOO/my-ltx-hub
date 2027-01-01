"""原站 HTTP 传输层：统一处理握手、加密请求、cookie 与会话。"""

from __future__ import annotations

import gzip
import http.cookiejar
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field

from .protocol import CryptoSession, LtxCryptoClient, random_rid

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/125.0.6422.61 Safari/537.36"
)


@dataclass
class ClaimQuota:
    """单次 claim 响应里的配额快照（原站返回的 quota 字段原样透传）。"""

    used: int = 0
    limit: int | None = None
    resetsAt: int = 0


@dataclass
class AccountState:
    """单个账号的运行时状态。"""

    email: str
    password: str
    # 账号独立 cookie（从浏览器提取，可选）
    cookie: str = ""
    # 运行时
    logged_in: bool = False
    session_token: str = ""  # auth cookie（set-cookie 下发）
    quota_used_today: int = 0
    quota_limit: int = 120
    quota_resets_at: int = 0  # epoch s
    paused: bool = False
    # 统计
    claimed_count: int = 0
    failed_count: int = 0
    last_error: str = ""


class LtxApiError(Exception):
    def __init__(self, status: int, reason: str = "", message: str = ""):
        super().__init__(f"HTTP {status} {reason}: {message}")
        self.status = status
        self.reason = reason
        self.message = message


class LtxOriginClient:
    """对 ltxlib.dpdns.org 的完整请求能力。"""

    def __init__(self, origin: str = "https://ltxlib.dpdns.org", account: AccountState | None = None,
                 verified_cookie: str = ""):
        self.origin = origin.rstrip("/")
        self.account = account
        self.verified_cookie = verified_cookie  # 全局 cookie（cf_clearance + ltx_*）
        self.cookiejar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(self.cookiejar)
        )
        self.crypto = LtxCryptoClient(self.origin)

    # ---- 底层请求 -----------------------------------------------------------

    def _raw_request(self, method: str, path: str, body: dict | None = None,
                     extra_headers: dict | None = None, timeout: int = 30,
                     max_retries: int = 3):
        """底层 HTTP 请求，带 SSL/网络错误自动重试（递增延迟）。"""
        url = self.origin + path
        data = None
        headers = {
            "User-Agent": UA,
            "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
            "Accept-Encoding": "gzip",
            "Origin": self.origin,
            "Referer": self.origin + "/",
        }
        if self.verified_cookie:
            headers["Cookie"] = self.verified_cookie
        if extra_headers:
            headers.update(extra_headers)
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers.setdefault("Content-Type", "application/json")
        req = urllib.request.Request(url, data=data, method=method, headers=headers)

        last_exc = None
        for attempt in range(max_retries):
            try:
                r = self.opener.open(req, timeout=timeout)
                status, raw = r.status, r.read()
                if raw[:2] == b"\x1f\x8b":
                    raw = gzip.decompress(raw)
                return status, raw
            except urllib.error.HTTPError as e:
                status, raw = e.code, e.read()
                if raw[:2] == b"\x1f\x8b":
                    raw = gzip.decompress(raw)
                return status, raw
            except Exception as e:  # noqa: BLE001
                last_exc = e
                # SSL EOF / 网络抖动时重试
                if attempt < max_retries - 1:
                    import time as _t
                    _t.sleep(2 * (attempt + 1))  # 2s, 4s, 6s
                    continue
        raise LtxApiError(0, "network", str(last_exc))

    def _json(self, status: int, raw: bytes) -> dict:
        try:
            return json.loads(raw.decode("utf-8", "replace"))
        except Exception as e:  # noqa: BLE001
            raise LtxApiError(status, "badjson", f"非 JSON 响应: {raw[:200]!r} ({e})")

    # ---- 握手 + 会话 --------------------------------------------------------

    def ensure_crypto_session(self) -> CryptoSession:
        if self.crypto._session and self.crypto._session.expires_at > time.time() * 1000 + 5000:
            return self.crypto._session
        status, raw = self._raw_request("POST", "/api/crypto/session",
                                         body=self.crypto.handshake_payload())
        if status != 200:
            d = self._json(status, raw)
            raise LtxApiError(status, d.get("reason", "handshake"), str(d.get("error", "")))
        return self.crypto.derive_session(self._json(status, raw))

    def signed_request(self, method: str, path: str, body: dict | None = None,
                       extra_cookies: str = "") -> dict:
        """带 ECDH 会话的加密请求。返回解密后的 JSON。"""
        sess = self.ensure_crypto_session()
        rid = random_rid()
        headers = self.crypto.request_headers(rid)
        if extra_cookies:
            headers["Cookie"] = extra_cookies
        status, raw = self._raw_request(method, path, body=body, extra_headers=headers)
        # 响应 envelope 解密
        env = self._json(status, raw)
        # 非加密错误响应（如 403 verify）直接返回
        if "body" not in env or "iv" not in env:
            return env
        try:
            return self.crypto.decrypt_response(env, method, path, rid, status)
        except Exception as e:  # noqa: BLE001
            raise LtxApiError(status, "decrypt", f"响应解密失败: {e}")

    # ---- 业务接口 -----------------------------------------------------------

    def login(self, email: str, password: str) -> dict:
        """POST /api/auth/login  {email, password}
        注意：原站所有 /api/*（除 /api/crypto/session 和 /api/verify）
        都在加密传输层后，必须走 signed_request 带 ECDH 会话头，否则 428。
        """
        return self.signed_request("POST", "/api/auth/login",
                                    body={"email": email, "password": password})

    def me(self) -> dict:
        """GET /api/auth/me（需登录 cookie）。"""
        return self.signed_request("GET", "/api/auth/me")

    def items_query(self, codes: list[str]) -> dict:
        """POST /api/items/query  获取指定番号的资源列表。
        body: {wantCodes:[...]}（原站参数名是 wantCodes，不是 codes）
        """
        return self.signed_request("POST", "/api/items/query", body={"wantCodes": codes})

    def claim(self, items: list[dict]) -> dict:
        """POST /api/resources/claim
        body: {items:[{code, resourceId}]}
        返回: {results:[{code, link, resourceId?}], newlyClaimed:[...], quota:{...}}
        """
        return self.signed_request("POST", "/api/resources/claim", body={"items": items})
