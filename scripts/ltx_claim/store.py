"""全局去重集合 + 落库存储。

职责（硬约束：每账号运行前必须去重，避免额度浪费）：

  1. 去重集合 dedup_set = movies.json 已有 code ∪ 历史 links CSV 已领 code
     - 这是"已处理过的 code"的唯一真相源
     - 候选队列永远 = (liqman CSV 无链接 code) - dedup_set

  2. 增量落盘（避免长时间运行丢数据）：
     - 每领到一条 link：
       a) 立即追加写 ltx_claim_local/links/<email>.csv（code, resourceId, link, claimed_at, day_quota_after）
       b) 立即更新 movies.json 的对应条目（若 code 已存在则覆盖 link；不存在则合成新条目）
       c) 立即把 code 加入 dedup_set（防止同账号批次内重复领）

  3. 断点续传：
     - 重跑时自动加载 links CSV 历史，dedup_set 自动包含所有已领 code
     - 不需要用户手动清理

目录结构（全部 .gitignore，不入仓）：
  E:\\git\\my-ltx-hub\\ltx_claim_local\\
    ├── accounts.json              ← 由用户维护（email/password + verified_cookie）
    ├── state\\
    │   ├── quota_latest.json      ← 最近一次额度快照
    │   ├── quota_YYYY-MM-DD.json  ← 每日额度快照
    │   └── report_YYYY-MM-DD.txt  ← 含"相比上次额度变更"的报告
    └── links\\
        └── <email>.csv            ← 每账号领过的 links（追加写）
"""

from __future__ import annotations

import csv
import json
import os
import time
from datetime import datetime, timezone
from pathlib import Path


class DedupStore:
    """全局去重集合 + 落库存储。"""

    def __init__(self, repo_root: str | Path, local_dir: str | Path = "ltx_claim_local"):
        self.repo_root = Path(repo_root)
        self.local_dir = self.repo_root / local_dir
        self.links_dir = self.local_dir / "links"
        self.state_dir = self.local_dir / "state"
        for d in (self.links_dir, self.state_dir):
            d.mkdir(parents=True, exist_ok=True)

        # 去重集合（code.upper()）
        self.dedup: set[str] = set()
        # code → CSV 行数据（用于报告）
        self.claimed_today: list[dict] = []
        # movies.json 顶层对象（dict，含 items list）
        self._movies: dict | None = None
        self._movies_path = self.repo_root / "data" / "movies.json"
        self._movies_loaded = False

    # ---- movies.json 加载/保存 ---------------------------------------------

    def load_movies(self) -> dict:
        """加载 movies.json（顶层 dict，条目在 d['items']）。"""
        if not self._movies_loaded:
            self._movies = json.loads(self._movies_path.read_text(encoding="utf-8"))
            self._movies_loaded = True
            # 把已有 code 全部塞进 dedup
            for it in self._movies.get("items", []):
                code = str(it.get("code") or "").upper()
                if code:
                    self.dedup.add(code)
        return self._movies

    def save_movies(self):
        """原子写回 movies.json。"""
        if self._movies is None:
            return
        tmp = self._movies_path.with_suffix(".json.tmp")
        tmp.write_text(
            json.dumps(self._movies, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        # Windows 上 movies.json 可能被杀毒/索引进程短暂占用，重试 10 次
        for attempt in range(10):
            try:
                os.replace(tmp, self._movies_path)
                return
            except PermissionError:
                if attempt == 9:
                    raise
                time.sleep(1.0)

    # ---- links CSV 历史加载（断点续传） -------------------------------------

    def load_historical_links(self):
        """扫描 links/*.csv，把历史领过的 code 加入 dedup。"""
        for csv_path in self.links_dir.glob("*.csv"):
            try:
                with csv_path.open(encoding="utf-8", newline="") as f:
                    reader = csv.DictReader(f)
                    for row in reader:
                        code = (row.get("code") or "").upper().strip()
                        if code:
                            self.dedup.add(code)
            except Exception:
                # CSV 损坏就跳过，不阻断主流程
                continue

    # ---- 候选队列 -----------------------------------------------------------

    def build_candidate_queue(self, csv_no_link_codes: list[str]) -> list[str]:
        """候选队列 = CSV 无链接 code - dedup_set。

        调用方传入"liqman CSV 中 links 为空的所有 code"，
        这里减去已经处理过的（movies.json 已有 + links CSV 历史）。
        """
        return [c.upper() for c in csv_no_link_codes if c.upper() not in self.dedup]

    # ---- 落库（每领到一条立刻写入） -----------------------------------------

    def append_claimed(self, email: str, code: str, resource_id: str, link: str,
                       day_quota_after: int, csv_row: dict | None = None):
        """领到一条 link 后立即落盘。

        1. 追加写 links/<email>.csv
        2. 更新 movies.json（已有 code 则覆盖 link；新 code 则合成条目）
        3. 加入 dedup 集合（防止同账号批次内重复领）
        """
        code_u = code.upper()
        claimed_at = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

        # 1. 追加 CSV
        safe_email = email.replace("@", "_at_").replace("+", "_")
        csv_path = self.links_dir / f"{safe_email}.csv"
        need_header = not csv_path.exists()
        with csv_path.open("a", encoding="utf-8", newline="") as f:
            writer = csv.writer(f)
            if need_header:
                writer.writerow(["code", "resourceId", "link", "claimed_at", "day_quota_after"])
            writer.writerow([code_u, resource_id, link, claimed_at, day_quota_after])

        # 2. 更新 movies.json
        movies = self.load_movies()
        items = movies.setdefault("items", [])
        target = None
        for it in items:
            if str(it.get("code") or "").upper() == code_u:
                target = it
                break
        if target is None:
            # 合成新条目（CSV 元数据 + claim link）
            target = {"code": code_u}
            if csv_row:
                # title/title_zh/date/maker/cover/url/score/votes/shot/added_at/director 直接抄
                for k in ("title", "title_zh", "date", "maker", "cover", "url",
                          "score", "votes", "shot", "added_at", "director"):
                    v = csv_row.get(k)
                    if v is not None and str(v).strip():
                        # 数值字段尝试转 int/float
                        if k in ("score",):
                            try:
                                target[k] = float(v)
                            except (ValueError, TypeError):
                                target[k] = v
                        elif k in ("votes",):
                            try:
                                target[k] = int(float(v))
                            except (ValueError, TypeError):
                                target[k] = v
                        else:
                            target[k] = v
                # actors 字段：CSV 是 "a | b | c"，转成 list（与现有 movies.json 结构对齐）
                actors_raw = (csv_row.get("actors") or "").strip()
                if actors_raw:
                    actors_list = [a.strip() for a in actors_raw.split("|") if a.strip()]
                    if actors_list:
                        target["actors"] = actors_list
                # added_at 必须是数字时间戳（与 movies.json 标准对齐）
                added_raw = str(csv_row.get("added_at") or "").strip()
                if added_raw:
                    try:
                        # CSV 格式是 '2026-12-28'，转成 Unix 时间戳
                        dt = datetime.strptime(added_raw, "%Y-%m-%d").replace(tzinfo=timezone.utc)
                        target["added_at"] = int(dt.timestamp())
                    except (ValueError, TypeError):
                        target["added_at"] = 0
                else:
                    target["added_at"] = 0
            items.append(target)

        target["link"] = link
        target["links"] = [link]
        target["hasLink"] = True
        target["linkType"] = "magnet" if link.startswith("magnet:") else "ed2k"
        if resource_id:
            target["linkId"] = resource_id

        # 3. 加入 dedup（实时防重）
        self.dedup.add(code_u)
        self.claimed_today.append({
            "email": email,
            "code": code_u,
            "link": link,
            "claimed_at": claimed_at,
            "day_quota_after": day_quota_after,
        })

    # ---- 账号异常回执 -------------------------------------------------------

    def write_account_alert(self, email: str, error_type: str, detail: str):
        """生成"账号异常"回执报告（每个异常账号一个独立 txt）。

        error_type: verify(需人机验证) / invalidCredentials(密码错) / network(网络错) / other
        """
        safe_email = email.replace("@", "_at_").replace("+", "_")
        alert_path = self.state_dir / f"账号异常_{safe_email}.txt"
        now = datetime.now().isoformat(timespec="seconds")

        type_map = {
            "verify": "需要人机验证（Turnstile）",
            "invalidCredentials": "密码错误",
            "network": "网络错误",
            "other": "其他错误",
        }
        type_cn = type_map.get(error_type, error_type)

        lines = [
            "=" * 50,
            "账号异常回执",
            "=" * 50,
            f"账号: {email}",
            f"异常类型: {type_cn}",
            f"发生时间: {now}",
            f"详细信息: {detail}",
            "",
            "--- 处理建议 ---",
        ]
        if error_type == "verify":
            lines.append("1. 在 115 浏览器中打开 https://ltxlib.dpdns.org")
            lines.append("2. 完成 Turnstile 人机验证")
            lines.append("3. F12 → Application → Cookies → 复制 ltx_verified=1 及其相关 cookie")
            lines.append("4. 把 cookie 发给助手，更新到 accounts.json 的 verified_cookie 字段")
        elif error_type == "invalidCredentials":
            lines.append("1. 确认邮箱密码是否正确")
            lines.append("2. 检查是否大小写敏感或含特殊字符被转义")
            lines.append("3. 修正后更新 accounts.json")
        elif error_type == "network":
            lines.append("1. 网络抖动，可稍后重试")
            lines.append("2. 检查是否被防火墙拦截")
        else:
            lines.append("1. 根据详细信息排查")
        lines.append("=" * 50)

        alert_path.write_text("\n".join(lines), encoding="utf-8")
        return str(alert_path)

    def snapshot_quota(self, accounts_state: list[dict]) -> dict:
        """把当前账号池额度快照落盘。

        accounts_state: [{email, used, limit, remaining, paused, last_error}]
        """
        today = datetime.now().strftime("%Y-%m-%d")
        snap = {
            "snapshot_at": int(time.time()),
            "snapshot_at_iso": datetime.now().isoformat(timespec="seconds"),
            "accounts": accounts_state,
        }
        # 写每日快照
        daily_path = self.state_dir / f"quota_{today}.json"
        daily_path.write_text(json.dumps(snap, ensure_ascii=False, indent=2), encoding="utf-8")
        # 写 latest（用于报告对比）
        latest_path = self.state_dir / "quota_latest.json"
        latest_path.write_text(json.dumps(snap, ensure_ascii=False, indent=2), encoding="utf-8")
        return snap

    def load_previous_snapshot(self) -> dict | None:
        """加载上一次额度快照（用于对比）。"""
        latest_path = self.state_dir / "quota_latest.json"
        if not latest_path.exists():
            return None
        try:
            return json.loads(latest_path.read_text(encoding="utf-8"))
        except Exception:
            return None

    def write_report(self, before_snap: dict | None, after_snap: dict,
                     stats: dict) -> str:
        """生成 report_YYYY-MM-DD.txt，含"相比上次额度变更"。

        stats: {
            "candidates_total": int,
            "claimed_total": int,
            "errors": int,
            "elapsed_sec": float,
            "account_runs": [{email, claimed, remaining_before, remaining_after}]
        }
        """
        today = datetime.now().strftime("%Y-%m-%d")
        report_path = self.state_dir / f"report_{today}.txt"

        before_map = {}
        if before_snap:
            for a in before_snap.get("accounts", []):
                before_map[a["email"]] = a

        lines = []
        lines.append("=" * 60)
        lines.append(f"LTX Claim 批量生产报告 - {today}")
        lines.append(f"生成时间: {datetime.now().isoformat(timespec='seconds')}")
        lines.append("=" * 60)
        lines.append("")
        lines.append(f"候选队列(去重后): {stats.get('candidates_total', 0)} 条")
        lines.append(f"本次成功领取: {stats.get('claimed_total', 0)} 条")
        lines.append(f"错误次数: {stats.get('errors', 0)}")
        lines.append(f"耗时: {stats.get('elapsed_sec', 0):.1f} 秒")
        lines.append("")
        lines.append("--- 账号额度变更（相比上次快照）---")
        for a in after_snap.get("accounts", []):
            email = a["email"]
            before = before_map.get(email)
            used_now = a.get("used", 0)
            limit = a.get("limit", 120)
            remain = a.get("remaining", limit - used_now)
            paused = a.get("paused", False)
            if before:
                used_before = before.get("used", 0)
                delta = used_now - used_before
                if delta > 0:
                    change = f"由 {used_before}/{limit} 变为 {used_now}/{limit}（本次新增 {delta} 条）"
                elif paused:
                    change = f"{used_now}/{limit}（暂停/已重置）"
                else:
                    change = f"{used_now}/{limit}（无变化）"
            else:
                change = f"{used_now}/{limit}（首次记录）"
            flag = " [暂停]" if paused else ""
            lines.append(f"  {email}: {change}{flag}")
            if a.get("last_error"):
                lines.append(f"    最近错误: {a['last_error']}")
        lines.append("")
        lines.append("--- 本次领取明细 ---")
        for r in self.claimed_today[:50]:
            lines.append(f"  [{r['claimed_at']}] {r['email']} | {r['code']} | 配额余 {r['day_quota_after']}")
        if len(self.claimed_today) > 50:
            lines.append(f"  ... 共 {len(self.claimed_today)} 条，仅展示前 50 条")
        lines.append("")
        lines.append(f"明细 CSV 见: {self.links_dir}")
        lines.append("=" * 60)

        report_path.write_text("\n".join(lines), encoding="utf-8")
        return str(report_path)
