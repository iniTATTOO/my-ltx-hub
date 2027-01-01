"""批量生产 CLI 入口。

用法（在 E:\\git\\my-ltx-hub 目录下运行）：

  # 1) dry-run：只看候选队列有多少，不实际请求
  python -m scripts.ltx_claim.cli --accounts accounts.json --dry-run

  # 2) 正式跑：所有可用账号串行跑，跑满 120 切下一个
  python -m scripts.ltx_claim.cli --accounts accounts.json

  # 3) 只跑前 N 个账号（小批量验证用）
  python -m scripts.ltx_claim.cli --accounts accounts.json --max-accounts 3

  # 4) 自定义批大小和限速
  python -m scripts.ltx_claim.cli --accounts accounts.json --batch-size 10 --sleep 1.5

accounts.json 格式（用户自己维护，绝不入仓）：
{
  "verified_cookie": "cf_clearance=...; ltx_c=...; ltx_crypto=...; ltx_pass=...; ltx_u=...",
  "accounts": [
    {"email": "aaa@163.com", "password": "..."},
    {"email": "bbb@qq.com",  "password": "..."}
  ]
}
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

# 支持 python -m scripts.ltx_claim.cli 与直接运行
if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))
    from scripts.ltx_claim.account_pool import AccountPool
    from scripts.ltx_claim.batch_runner import BatchRunner
    from scripts.ltx_claim.store import DedupStore
else:
    from .account_pool import AccountPool
    from .batch_runner import BatchRunner
    from .store import DedupStore


def main():
    ap = argparse.ArgumentParser(description="LTX 链接补全批量生产脚本")
    ap.add_argument("--accounts", default="accounts.json",
                    help="账号池 JSON 文件路径（默认仓库根 accounts.json）")
    ap.add_argument("--local-dir", default="ltx_claim_local",
                    help="本地状态目录（默认仓库根 ltx_claim_local/）")
    ap.add_argument("--batch-size", type=int, default=10,
                    help="每批 claim 多少条 code（默认 10）")
    ap.add_argument("--sleep", type=float, default=1.0,
                    help="每批之间 sleep 秒数（默认 1.0）")
    ap.add_argument("--max-accounts", type=int, default=None,
                    help="本次最多跑几个账号（默认 None=全部）")
    ap.add_argument("--dry-run", action="store_true",
                    help="只打印候选队列统计，不实际请求 claim")
    args = ap.parse_args()

    root = Path(__file__).resolve().parent.parent.parent
    accounts_path = Path(args.accounts)
    if not accounts_path.is_absolute():
        accounts_path = root / accounts_path

    if not accounts_path.exists():
        print(f"[cli] 账号文件不存在: {accounts_path}")
        sys.exit(1)

    print(f"[cli] 加载账号池: {accounts_path}")
    pool = AccountPool.from_file(accounts_path)
    print(f"[cli] 账号数: {len(pool.accounts)}, "
          f"共享 cookie 长度: {len(pool.verified_cookie)}")

    store = DedupStore(root, local_dir=args.local_dir)
    runner = BatchRunner(pool, store, batch_size=args.batch_size, sleep_sec=args.sleep)

    # 准备 catalog（拉 CSV + 加载去重集合）
    runner.prepare_catalog()
    remaining = runner.remaining_candidates()
    print(f"[cli] 去重后剩余候选: {len(remaining)} 条")
    print(f"[cli] 前 10 个候选: {remaining[:10]}")

    if args.dry_run:
        print("\n[cli] dry-run 模式，不实际请求 claim")
        print(f"[cli] 账号池概览:")
        print(pool.summary())
        return

    # 正式跑
    stats = runner.run_all(max_accounts=args.max_accounts, dry_run=False)

    # 落盘账号池状态（不存密码）
    state_path = store.state_dir / "pool_state.json"
    pool.save_state(state_path)
    print(f"\n[cli] 账号池状态已落盘: {state_path}")
    print(f"[cli] 本次运行汇总:")
    print(f"  候选队列原始: {stats['candidates_total']}")
    print(f"  剩余候选:     {stats['remaining_after']}")
    print(f"  本次领取:     {stats['claimed_total']}")
    print(f"  错误次数:     {stats['errors']}")
    print(f"  耗时:         {stats['elapsed_sec']:.1f} 秒")
    print("\n[cli] 账号池最终额度:")
    print(pool.summary())


if __name__ == "__main__":
    main()
