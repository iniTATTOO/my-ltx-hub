#!/usr/bin/env python3
"""本地一键合并多镜像仓库数据（只增不删，按指纹去重）。

流程（严格对应 sync.yml 的数据合并步骤，但跳过网络抓取类）：
  1. sync_ltx_catalogue.py     — 拉 liqman 每日 CSV，增量合并（有链接才入库）
  2. merge_mirror_snapshots.py — 合并十几个 GitHub 镜像，只补空白字段 + 新增资源去重
  3. normalize_link_flags.py  — 校正 hasLink 标记
  4. normalize_resources.py    — 补全多资源列表
  5. clean_actors.py          — 清理占位演员
  6. build_catalog.py          — 重建 catalog.json

硬约束：
  - 绝不删除 movies.json 里任何已有条目
  - 新增条目必须有真实下载链接（ed2k/magnet 指纹去重）
  - 只补空白元数据，不覆盖已有值

用法：
  python scripts/local_merge_mirrors.py            # 完整跑
  python scripts/local_merge_mirrors.py --dry-run # 只测算
  python scripts/local_merge_mirrors.py --skip-liqman  # 跳过 liqman CSV
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MOVIES_PATH = ROOT / "data" / "movies.json"


def count_items() -> int:
    try:
        d = json.loads(MOVIES_PATH.read_text(encoding="utf-8"))
        return len(d.get("items", []))
    except Exception:
        return -1


def run_step(name: str, cmd: list[str], dry: bool) -> bool:
    """执行一个步骤，返回是否成功。"""
    print(f"\n{'='*50}")
    print(f"  步骤: {name}")
    print(f"  命令: {' '.join(cmd)}")
    print(f"{'='*50}")
    if dry:
        print("  [DRY-RUN] 跳过执行")
        return True
    try:
        result = subprocess.run(
            cmd, cwd=str(ROOT), capture_output=True, text=True,
            encoding="utf-8", errors="replace", timeout=600,
        )
        # 打印最后 15 行输出
        output = (result.stdout or "") + (result.stderr or "")
        lines = output.strip().splitlines()
        for line in lines[-15:]:
            print(f"  {line}")
        if result.returncode != 0:
            print(f"  ⚠️  退出码 {result.returncode}（非致命，继续下一步）")
            return False
        return True
    except subprocess.TimeoutExpired:
        print(f"  ⚠️  超时 600s，继续下一步")
        return False
    except Exception as e:
        print(f"  ⚠️  异常: {e}")
        return False


def main() -> int:
    ap = argparse.ArgumentParser(description="本地一键合并镜像数据（只增不删）")
    ap.add_argument("--dry-run", action="store_true", help="只测算不执行")
    ap.add_argument("--skip-liqman", action="store_true", help="跳过 liqman CSV 同步")
    ap.add_argument("--skip-mirror", action="store_true", help="跳过 GitHub 镜像合并")
    args = ap.parse_args()
    dry = args.dry_run

    print("=" * 60)
    print(f"  本地镜像合并（只增不删）  {'[DRY-RUN]' if dry else ''}")
    print(f"  时间: {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M:%S UTC')}")
    print("=" * 60)

    before = count_items()
    print(f"\n合并前 movies.json: {before} 条")

    steps: list[tuple[str, list[str], bool]] = []

    if not args.skip_liqman:
        steps.append((
            "同步 liqman 每日 CSV（增量合并，有链接才入库）",
            [sys.executable, "scripts/sync_ltx_catalogue.py"],
            True,  # 关键步骤，失败则停
        ))
    else:
        print("\n[跳过] liqman CSV 同步（--skip-liqman）")

    if not args.skip_mirror:
        steps.append((
            "合并 GitHub 镜像快照（只补空白字段 + 指纹去重）",
            [sys.executable, "scripts/merge_mirror_snapshots.py", "--budget", "240"],
            False,
        ))
    else:
        print("\n[跳过] GitHub 镜像合并（--skip-mirror）")

    steps += [
        ("校正 hasLink 标记", [sys.executable, "scripts/normalize_link_flags.py"], False),
        ("补全多资源列表 resources", [sys.executable, "scripts/normalize_resources.py"], False),
        ("清理占位演员", [sys.executable, "scripts/clean_actors.py"], False),
        ("重建 catalog.json", [sys.executable, "scripts/build_catalog.py"], False),
    ]

    for name, cmd, critical in steps:
        ok = run_step(name, cmd, dry)
        if not ok and critical:
            print(f"\n❌ 关键步骤失败: {name}")
            if not dry:
                break

    after = count_items()
    print(f"\n{'='*60}")
    print(f"  合并前: {before} 条")
    print(f"  合并后: {after} 条")
    if after >= before:
        print(f"  新增: +{after - before} 条（无删除 ✅）")
    else:
        print(f"  ⚠️  条目减少 {before - after} 条！检查是否有脚本误删")
    print(f"{'='*60}")
    return 0 if after >= before else 1


if __name__ == "__main__":
    raise SystemExit(main())
