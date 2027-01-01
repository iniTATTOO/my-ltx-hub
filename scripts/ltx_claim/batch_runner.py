"""批量生产调度器：账号串行轮换，跑满一个切下一个。

设计要点（按用户硬约束）：
  1. 串行不并行（避免 IP 被封 + 账号同时被风控）
  2. 用完一个账号的 120 额度再切下一个（不分散）
  3. **每个账号运行前，必须重新去重候选队列**——防止 code 在两账号间重复领取
  4. 每个账号运行前后都打一次额度快照，便于报告对比
  5. 中间任何时刻 Ctrl+C 中断，movies.json 和 links CSV 已落盘，重跑自动续传
"""

from __future__ import annotations

import json
import time
from datetime import datetime
from pathlib import Path

from .account_pool import AccountPool
from .resolver import BatchResolver, fetch_liqman_catalog
from .store import DedupStore
from .transport import AccountState


class BatchRunner:
    def __init__(self, pool: AccountPool, store: DedupStore,
                 batch_size: int = 10, sleep_sec: float = 1.0):
        self.pool = pool
        self.store = store
        self.batch_size = batch_size
        self.sleep_sec = sleep_sec
        self.csv_rows: list[dict] = []
        self.csv_no_link_codes: list[str] = []
        self.account_runs: list[dict] = []
        self.start_ts = time.time()
        # 本轮已尝试但未成功领 link 的账号（避免死循环反复重试同一失败账号）
        self.failed_emails: set[str] = set()

    def prepare_catalog(self):
        """拉取 liqman CSV + 加载历史去重集合。"""
        print("[runner] 拉取 liqman CSV ...")
        self.csv_rows, self.csv_no_link_codes = fetch_liqman_catalog()
        print(f"[runner] CSV 共 {len(self.csv_rows)} 行, 无链接 code {len(self.csv_no_link_codes)} 个")

        # 加载 movies.json + links CSV 历史 → dedup 集合
        self.store.load_movies()
        self.store.load_historical_links()
        print(f"[runner] 去重集合大小: {len(self.store.dedup)}（movies.json + 历史 links CSV）")

    def remaining_candidates(self) -> list[str]:
        """当前剩余候选（已去重）。"""
        return self.store.build_candidate_queue(self.csv_no_link_codes)

    def _snapshot_accounts(self) -> list[dict]:
        """把当前账号池状态转成可序列化快照。"""
        out = []
        for a in self.pool.accounts:
            used = a.quota_used_today
            limit = a.quota_limit or 120
            out.append({
                "email": a.email,
                "used": used,
                "limit": limit,
                "remaining": max(0, limit - used),
                "paused": a.paused,
                "last_error": a.last_error,
                "claimed_total": a.claimed_count,
                "failed_total": a.failed_count,
            })
        return out

    def _pick_runnable_account(self):
        """从账号池选一个：未暂停、未超配额、且本轮未失败过的账号。"""
        # 先让 pool 自己轮换找一个可用账号
        for _ in range(len(self.pool.accounts)):
            a = self.pool.pick_available()
            if not a:
                return None
            if a.email in self.failed_emails:
                # 本轮已失败过，跳过；把 idx 前移继续找下一个
                continue
            return a
        return None

    def run_all(self, max_accounts: int | None = None, dry_run: bool = False) -> dict:
        """串行跑所有可用账号。

        max_accounts: 本次最多跑几个账号（调试用）
        返回运行统计。
        """
        if not self.csv_rows:
            self.prepare_catalog()

        # 运行前快照（用于报告对比）
        before_snap = self.store.load_previous_snapshot()

        total_claimed = 0
        account_count = 0

        while True:
            # 每轮都重新计算剩余候选（被其他账号领过的立即剔除）
            candidates = self.remaining_candidates()
            if not candidates:
                print("[runner] 候选队列已空，结束")
                break

            # 选下一个可用账号（跳过本轮已失败的）
            account = self._pick_runnable_account()
            if not account:
                print("[runner] 没有可运行的账号（全暂停/配额用尽/本轮已失败），结束")
                break

            account_count += 1
            if max_accounts and account_count > max_accounts:
                print(f"[runner] 达到 max_accounts={max_accounts}，提前结束")
                break

            print(f"\n[runner] === 切换到账号 {account.email} "
                  f"(剩余候选 {len(candidates)} 条) ===")

            # 关键：每个账号运行前再确认一次去重（剔除已经被前序账号领过的）
            fresh_candidates = self.store.build_candidate_queue(self.csv_no_link_codes)
            if not fresh_candidates:
                print(f"[runner] {account.email} 启动前发现候选已空，跳过")
                break

            # 限制单账号本次最多跑多少条（避免一个账号跑 5470 条太久）
            # 但用户说"用完 120 再切"，所以这里不截断，靠配额自然停止
            resolver = BatchResolver(self.pool, self.store, self.csv_rows)
            run_result = resolver.run_account(
                account=account,
                candidates=fresh_candidates,
                batch_size=self.batch_size,
                sleep_sec=self.sleep_sec,
                dry_run=dry_run,
            )
            run_result["remaining_candidates_after"] = len(self.remaining_candidates())
            self.account_runs.append(run_result)
            total_claimed += run_result["claimed"]

            print(f"[runner] {account.email} 本次领 {run_result['claimed']} 条, "
                  f"剩余候选 {run_result['remaining_candidates_after']}, "
                  f"原因: {run_result['stopped_reason'] or '正常结束'}")

            # 关键：如果该账号本次一条都没领到，记入 failed_emails，避免死循环
            if run_result["claimed"] == 0:
                self.failed_emails.add(account.email)
                # 生成异常回执报告
                err = account.last_error or run_result.get("stopped_reason", "")
                if "人机验证" in err or "verify" in err:
                    alert_path = self.store.write_account_alert(account.email, "verify", err)
                    print(f"[runner] 已生成异常回执: {alert_path}")
                elif "密码" in err or "invalidCredentials" in err:
                    alert_path = self.store.write_account_alert(account.email, "invalidCredentials", err)
                    print(f"[runner] 已生成异常回执: {alert_path}")
                elif "网络" in err or "SSL" in err or "network" in err:
                    alert_path = self.store.write_account_alert(account.email, "network", err)
                    print(f"[runner] 已生成异常回执: {alert_path}")

            # 每个账号结束立即落库一次 movies.json（中间断点保护）
            if not dry_run:
                self.store.save_movies()

            # 如果当前账号不是因为额度用尽停下，且还有候选，就切下一个账号
            # 如果当前账号额度已用尽，pick_available 会自动选下一个可用账号
            # 循环继续

        # 最终快照 + 报告
        after_snap = self.store.snapshot_quota(self._snapshot_accounts())
        elapsed = time.time() - self.start_ts
        stats = {
            "candidates_total": len(self.csv_no_link_codes),
            "remaining_after": len(self.remaining_candidates()),
            "claimed_total": total_claimed,
            "errors": sum(r["errors"] for r in self.account_runs),
            "elapsed_sec": elapsed,
            "account_runs": self.account_runs,
        }
        report_path = self.store.write_report(before_snap, after_snap, stats)
        print(f"\n[runner] 报告已生成: {report_path}")
        return stats
