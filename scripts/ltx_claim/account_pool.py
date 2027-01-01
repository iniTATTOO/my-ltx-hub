"""账号池：62 账号轮换、每账号额度跟踪、失效检测。

账号凭证来源：用户在浏览器手动注册后，把 email/password 导出。
关键约束（来自 orig_api.js gate）：
  原站对所有 /api/* 要求 ltx_verified=1 cookie（Turnstile 通过标记）。
  该 cookie 是浏览器级别的，不是账号级别的 —— 用户从浏览器导出一份即可共用。
  但 ltx_pass / ltx_u 是账号级的，每个账号需要独立导出 cookie。
"""

from __future__ import annotations

import json
import os
import time
from pathlib import Path

from .transport import AccountState, LtxApiError, LtxOriginClient


class AccountPool:
    def __init__(self, accounts: list[AccountState], verified_cookie: str = ""):
        self.accounts = accounts
        self.verified_cookie = verified_cookie  # 共享 cookie（cf_clearance + ltx_c）
        self._idx = 0
        self._clients: dict[str, LtxOriginClient] = {}

    # ---- 加载/保存 -----------------------------------------------------------

    @classmethod
    def from_file(cls, path: str | Path) -> "AccountPool":
        """从 JSON 文件加载账号池。
        文件格式（新结构，每账号可带独立 cookie）:
        {
          "verified_cookie": "cf_clearance=...; ltx_c=...",   // 共享 cookie
          "accounts": [
            {"email": "aaa@163.com", "password": "...", "cookie": "ltx_pass=...; ltx_u=..."},
            {"email": "bbb@qq.com", "password": "..."}          // 无独立 cookie 则回退共享
          ]
        }
        """
        p = Path(path)
        data = json.loads(p.read_text(encoding="utf-8"))
        verified_cookie = data.get("verified_cookie", "")
        accounts = [
            AccountState(
                email=a["email"],
                password=a["password"],
                cookie=a.get("cookie", ""),
            )
            for a in data.get("accounts", [])
        ]
        return cls(accounts, verified_cookie)

    def save_state(self, path: str | Path):
        """把每个账号的额度统计落盘（不存密码，只存状态）。"""
        out = {
            "updated_at": int(time.time()),
            "accounts": [
                {
                    "email": a.email,
                    "claimed_count": a.claimed_count,
                    "failed_count": a.failed_count,
                    "quota_used_today": a.quota_used_today,
                    "quota_limit": a.quota_limit,
                    "quota_resets_at": a.quota_resets_at,
                    "paused": a.paused,
                    "last_error": a.last_error,
                }
                for a in self.accounts
            ],
        }
        Path(path).write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")

    # ---- 选择账号 -----------------------------------------------------------

    def pick_available(self) -> AccountState | None:
        """选一个当前可用的账号（未暂停、未超配额）。"""
        now = time.time()
        # 先看暂停账号是否已到重置时间
        for a in self.accounts:
            if a.paused and a.quota_resets_at and now >= a.quota_resets_at:
                a.paused = False
                a.quota_used_today = 0
        # 轮换找第一个可用的
        for _ in range(len(self.accounts)):
            a = self.accounts[self._idx % len(self.accounts)]
            self._idx += 1
            if a.paused:
                continue
            if a.quota_limit and a.quota_used_today >= a.quota_limit:
                continue
            return a
        return None

    def client_for(self, account: AccountState) -> LtxOriginClient:
        """获取（或新建）某账号的 API client。

        cookie 优先级：
          1. 账号独立 cookie（account.cookie，含 ltx_pass + ltx_u）
          2. 合并共享 verified_cookie 的 cf_clearance + ltx_c + ltx_crypto
        """
        if account.email not in self._clients:
            # 合并 cookie：共享部分 + 账号专属部分
            merged_cookie = self._merge_cookies(self.verified_cookie, account.cookie)
            self._clients[account.email] = LtxOriginClient(
                account=account, verified_cookie=merged_cookie
            )
        return self._clients[account.email]

    @staticmethod
    def _merge_cookies(shared: str, account_cookie: str) -> str:
        """合并共享 cookie 和账号独立 cookie。

        共享部分（cf_clearance, ltx_c, ltx_crypto）来自 verified_cookie
        账号部分（ltx_pass, ltx_u）来自 account.cookie
        如果账号独立 cookie 已包含全部字段，则直接用账号的。
        """
        # 解析共享 cookie
        shared_parts = {}
        for part in shared.split(";"):
            part = part.strip()
            if "=" in part:
                k, v = part.split("=", 1)
                shared_parts[k.strip()] = v.strip()

        # 解析账号 cookie
        account_parts = {}
        for part in account_cookie.split(";"):
            part = part.strip()
            if "=" in part:
                k, v = part.split("=", 1)
                account_parts[k.strip()] = v.strip()

        # 合并：账号字段覆盖共享字段
        merged = {**shared_parts, **account_parts}
        return "; ".join(f"{k}={v}" for k, v in merged.items())

    # ---- 登录 ---------------------------------------------------------------

    def login_account(self, account: AccountState) -> bool:
        """用 email+password 登录某账号。返回是否成功。

        检测业务级失败响应（HTTP 200 但 body 含 error/reason）：
        - reason == "verify": 需要人机验证
        - reason == "invalidCredentials": 密码错误
        - reason == "accountLocked": 账号锁定
        """
        client = self.client_for(account)
        try:
            # 先握手（gate 要求 verified cookie）
            resp = client.login(account.email, account.password)

            # 检测业务级失败响应
            if resp.get("error") or resp.get("reason"):
                reason = resp.get("reason", "")
                error_msg = resp.get("error", "未知错误")
                account.last_error = f"登录失败[{reason}]: {error_msg}"
                account.failed_count += 1
                # 标记异常类型
                if reason == "verify":
                    account.paused = True  # 需要人机验证，暂停本轮
                    account.last_error = f"需要人机验证: {error_msg}"
                elif reason == "invalidCredentials":
                    account.paused = True
                    account.last_error = f"密码错误: {error_msg}"
                elif reason == "accountLocked":
                    account.paused = True
                    account.last_error = f"账号锁定: {error_msg}"
                return False

            # 成功登录
            account.logged_in = True
            account.session_token = resp.get("token", "")
            account.last_error = ""
            return True
        except LtxApiError as e:
            account.last_error = str(e)
            account.failed_count += 1
            # 网络错误（SSL EOF 等）不暂停账号，只记录
            if "SSL" in str(e) or "network" in str(e):
                account.last_error = f"网络错误: {e}"
            return False

    # ---- 额度反馈 -----------------------------------------------------------

    def on_claimed(self, account: AccountState, n: int):
        account.claimed_count += n
        account.quota_used_today += n

    def on_quota_exceeded(self, account: AccountState, resets_at: int = 0):
        account.paused = True
        account.quota_resets_at = resets_at
        account.last_error = "daily quota exceeded"

    def summary(self) -> str:
        """输出人类可读的额度汇总。"""
        lines = []
        avail = sum(1 for a in self.accounts if not a.paused and (not a.quota_limit or a.quota_used_today < a.quota_limit))
        total_claimed = sum(a.claimed_count for a in self.accounts)
        lines.append(f"账号池: {len(self.accounts)} 个账号, 当前可用 {avail} 个, 累计领链 {total_claimed} 条")
        for a in self.accounts:
            status = "暂停" if a.paused else "可用"
            limit = a.quota_limit or "?"
            lines.append(f"  {a.email}: {a.quota_used_today}/{limit} [{status}] 累计{a.claimed_count} 失败{a.failed_count}")
        return "\n".join(lines)
