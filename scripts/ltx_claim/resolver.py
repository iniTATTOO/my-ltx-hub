"""链接补全解析器（批量生产版）。

流程：
  1. 从 liqman CSV 拉取 links 为空的所有 code
  2. 通过 DedupStore 去重（movies.json 已有 + links CSV 历史已领）
  3. 每个账号运行前，重新拉一次去重后的候选队列（避免同 code 被两账号重复领）
  4. 分批调 /api/items/query → 拿 linkId
  5. 调 /api/resources/claim 领 link
  6. 每领到一条立刻落库（DedupStore.append_claimed）
"""

from __future__ import annotations

import csv
import gzip
import io
import json
import time
import urllib.request
from pathlib import Path

from .account_pool import AccountPool
from .store import DedupStore
from .transport import LtxApiError, AccountState, LtxOriginClient

LIQMAN_CSV_URL = "https://raw.githubusercontent.com/liqman/ltx-catalogue/main/data/ltx_catalogue.csv"


def fetch_liqman_catalog() -> tuple[list[dict], list[str]]:
    """拉取 liqman CSV。返回 (全部行列表, 无链接 code 列表)。

    用 utf-8-sig 解码去 BOM，否则 code 读不到。
    带 SSL 重试（3 次）。
    """
    req = urllib.request.Request(LIQMAN_CSV_URL, headers={"User-Agent": "Mozilla/5.0"})
    raw = None
    last_exc = None
    for attempt in range(3):
        try:
            raw = urllib.request.urlopen(req, timeout=60).read()
            break
        except Exception as e:
            last_exc = e
            if attempt < 2:
                import time as _t
                _t.sleep(2 * (attempt + 1))
    if raw is None:
        raise RuntimeError(f"拉取 liqman CSV 失败(3 次重试): {last_exc}")
    if raw[:2] == b"\x1f\x8b":
        raw = gzip.decompress(raw)
    text = raw.decode("utf-8-sig")
    reader = csv.DictReader(io.StringIO(text))
    rows = list(reader)
    no_link_codes = []
    for r in rows:
        code = (r.get("code") or "").upper().strip()
        if not code:
            continue
        links = (r.get("links") or "").strip()
        if not links:
            no_link_codes.append(code)
    return rows, no_link_codes


class BatchResolver:
    """批量 claim 解析器：在指定账号上跑候选队列。"""

    def __init__(self, pool: AccountPool, store: DedupStore, csv_rows: list[dict]):
        self.pool = pool
        self.store = store
        # code → CSV 行（用于合成新条目时拿元数据）
        self.csv_by_code = {
            (r.get("code") or "").upper().strip(): r
            for r in csv_rows
            if (r.get("code") or "").strip()
        }
        self.stats = {
            "queried": 0,
            "claim_attempted": 0,
            "claimed": 0,
            "no_resource": 0,
            "quota_exceeded": 0,
            "errors": 0,
        }

    def run_account(self, account: AccountState, candidates: list[str],
                    batch_size: int = 10, sleep_sec: float = 1.0,
                    dry_run: bool = False) -> dict:
        """在单个账号上跑候选队列。

        candidates: 该账号专属的候选 code 列表（已去重，不会与其他账号重叠）
        返回该账号本次运行的统计。
        """
        result = {
            "email": account.email,
            "claimed": 0,           # 本次运行领到的条数
            "claimed_before_run": account.claimed_count,  # 运行前累计
            "queried": 0,
            "errors": 0,
            "quota_exceeded": False,
            "stopped_reason": "",
        }

        client = self.pool.client_for(account)

        # 检查 cookie 是否已认证（跳过 login，直接用数据库提取的会话）
        try:
            me = client.me()
            if me.get("authenticated"):
                quota = me.get("resourceQuota", {}) or {}
                account.quota_used_today = int(quota.get("used", 0))
                limit = quota.get("limit")
                if limit:
                    account.quota_limit = int(limit)
                resets = quota.get("resetAt") or quota.get("resetsAt") or 0
                if resets:
                    account.quota_resets_at = int(resets)
                account.logged_in = True
                account.last_error = ""
                print(f"[resolver] {account.email} cookie 已认证, "
                      f"配额 {account.quota_used_today}/{account.quota_limit}")
            else:
                # cookie 未认证，尝试 login
                if not account.logged_in:
                    ok = self.pool.login_account(account)
                    if not ok:
                        result["stopped_reason"] = f"登录失败: {account.last_error}"
                        return result
        except LtxApiError as e:
            result["stopped_reason"] = f"查配额失败: {e}"
            return result

        # 分批处理
        for i in range(0, len(candidates), batch_size):
            batch = candidates[i:i + batch_size]
            # 批次前再次确认账号还有额度
            if account.quota_limit and account.quota_used_today >= account.quota_limit:
                result["stopped_reason"] = f"额度用尽 {account.quota_used_today}/{account.quota_limit}"
                result["quota_exceeded"] = True
                break

            try:
                # 1. query 拿 linkId
                qresp = client.items_query(batch)
                self.stats["queried"] += len(batch)
                result["queried"] += len(batch)
                items = qresp.get("items") or []

                # 2. 构造 claim_items：用 item 自带的 linkId
                claim_items = []
                for it in items:
                    code = str(it.get("code") or "").upper()
                    link_id = it.get("linkId") or ""
                    if not link_id:
                        self.stats["no_resource"] += 1
                        continue
                    # 二次去重：防止批次内或其他账号已领
                    if code in self.store.dedup:
                        continue
                    claim_items.append({"code": code, "resourceId": link_id})

                if not claim_items:
                    continue

                # 3. claim
                if dry_run:
                    print(f"[dry-run] {account.email} 将 claim {len(claim_items)} 条: "
                          f"{json.dumps(claim_items[:2], ensure_ascii=False)}")
                    continue

                cresp = client.claim(claim_items)

                # 配额用尽检测
                quota = cresp.get("quota") or {}
                if cresp.get("reason") == "dailyQuotaExceeded" or \
                        (quota.get("remaining") == 0 and quota.get("used") == quota.get("limit")):
                    resets = quota.get("resetsAt") or account.quota_resets_at
                    self.pool.on_quota_exceeded(account, int(resets) if resets else 0)
                    result["quota_exceeded"] = True
                    result["stopped_reason"] = f"额度用尽 {quota.get('used', '?')}/{quota.get('limit', '?')}"
                    # 即使额度用尽，也把本次响应里成功的结果落库
                    results = cresp.get("results") or []
                    for row in results:
                        self._persist_row(account, row)
                    break

                # 更新账号配额
                if quota:
                    account.quota_used_today = int(quota.get("used", account.quota_used_today))
                    if quota.get("limit"):
                        account.quota_limit = int(quota.get("limit"))
                    if quota.get("resetsAt"):
                        account.quota_resets_at = int(quota.get("resetsAt"))

                # 4. 落库
                results = cresp.get("results") or []
                for row in results:
                    self._persist_row(account, row)

                time.sleep(sleep_sec)
            except LtxApiError as e:
                self.stats["errors"] += 1
                result["errors"] += 1
                account.last_error = str(e)
                account.failed_count += 1
                print(f"[resolver] {account.email} 错误: {e}")
                if e.status == 429:
                    result["stopped_reason"] = f"429 限流"
                    break
                time.sleep(5)

        result["claimed"] = account.claimed_count - result["claimed_before_run"]
        return result

    def _persist_row(self, account: AccountState, row: dict):
        """把 claim 结果落库（movies.json + links CSV + dedup 集合）。"""
        code = str(row.get("code") or "").upper()
        link = row.get("link") or ""
        resource_id = row.get("resourceId") or ""
        if not code or not link:
            return
        day_quota_after = account.quota_limit - account.quota_used_today
        csv_row = self.csv_by_code.get(code)
        self.store.append_claimed(
            email=account.email,
            code=code,
            resource_id=resource_id,
            link=link,
            day_quota_after=day_quota_after,
            csv_row=csv_row,
        )
        self.pool.on_claimed(account, 1)
        self.stats["claimed"] += 1
