#!/usr/bin/env python3
"""本地自动同步脚本：检测 movies.json / catalog.json 更新，自动拉取合并并推送。

流程：
  1. 检查本地 git 状态，有未提交改动则自动 commit
  2. git fetch origin main，对比本地/远端 HEAD
  3. 三种情况：
     - 相同：无更新，退出
     - 本地领先：直接 push
     - 远端领先或分叉：git pull --no-rebase -X ours（本地优先，保住 claim 链接）
  4. 如果 pull 后 movies.json 有变化 → 重新 build_catalog.py → 再 push

用法：
  python scripts/local_sync.py
  python scripts/local_sync.py --dry-run    # 只检测不执行
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
MOVIES_PATH = DATA_DIR / "movies.json"
CATALOG_PATH = DATA_DIR / "catalog.json"


def run_git(*args: str, check: bool = True) -> tuple[int, str]:
    """执行 git 命令，返回 (returncode, output)。"""
    result = subprocess.run(
        ["git", *args],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    output = (result.stdout + result.stderr).strip()
    if check and result.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)} 失败:\n{output}")
    return result.returncode, output


def git_sha(rev: str) -> str:
    """获取某个 ref 的 SHA。"""
    _, out = run_git("rev-parse", rev, check=True)
    return out.strip()


def git_status() -> str:
    """获取 git status --porcelain 输出。"""
    _, out = run_git("status", "--porcelain", check=True)
    return out.strip()


def count_items() -> int:
    """读取 movies.json 的条目数。"""
    try:
        d = json.loads(MOVIES_PATH.read_text(encoding="utf-8"))
        return len(d.get("items", []))
    except Exception:
        return -1


def main() -> int:
    ap = argparse.ArgumentParser(description="本地自动同步 movies.json / catalog.json")
    ap.add_argument("--dry-run", action="store_true", help="只检测不执行写操作")
    args = ap.parse_args()

    dry = args.dry_run
    print("=" * 60)
    print(f"  本地自动同步  {'[DRY-RUN]' if dry else ''}")
    print(f"  时间: {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M:%S UTC')}")
    print("=" * 60)

    # ---- 第 1 步：检查本地 git 状态 ----
    print("\n[1/5] 检查本地 git 状态...")
    status = git_status()
    if status:
        changed_files = [line.split(maxsplit=1)[1] for line in status.splitlines() if line.strip()]
        print(f"  检测到未提交改动 ({len(changed_files)} 个文件):")
        for f in changed_files[:10]:
            print(f"    - {f}")
        if len(changed_files) > 10:
            print(f"    ... 还有 {len(changed_files) - 10} 个")

        if dry:
            print("  [DRY-RUN] 跳过自动 commit")
        else:
            print("  自动 commit...")
            run_git("add", "data/movies.json", "data/catalog.json")
            run_git("commit", "-m", f"auto sync: commit local changes {datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}", check=False)
    else:
        print("  工作区干净，无未提交改动")

    # ---- 第 2 步：fetch 远端 ----
    print("\n[2/5] fetch 远端 main...")
    run_git("fetch", "origin", "main", check=True)

    local_sha = git_sha("HEAD")
    remote_sha = git_sha("origin/main")
    print(f"  本地 HEAD:  {local_sha[:8]}")
    print(f"  远端 HEAD:  {remote_sha[:8]}")

    # ---- 第 3 步：对比本地/远端 ----
    print("\n[3/5] 对比本地与远端...")

    if local_sha == remote_sha:
        print("  ✅ 本地与远端一致，无需操作")
        print(f"  movies.json 条目数: {count_items()}")
        return 0

    # 判断谁领先
    _, local_contains_remote = run_git("merge-base", "--is-ancestor", "origin/main", "HEAD", check=False)
    _, remote_contains_local = run_git("merge-base", "--is-ancestor", "HEAD", "origin/main", check=False)

    if local_contains_remote == 0:
        # 本地包含远端 → 本地领先
        print("  本地领先远端，直接 push")
        if dry:
            print("  [DRY-RUN] 跳过 push")
        else:
            run_git("push", "origin", "main", check=True)
            print("  ✅ push 完成")

    elif remote_contains_local == 0:
        # 远端包含本地 → 远端领先
        print("  远端领先本地，执行 pull")
        if dry:
            print("  [DRY-RUN] 跳过 pull")
        else:
            before = count_items()
            run_git("pull", "origin", "main", "--no-rebase", "-X", "ours", check=True)
            after = count_items()
            print(f"  pull 完成: {before} → {after} 条")

            # ---- 第 4 步：pull 后重建 catalog ----
            print("\n[4/5] 检查是否需要重建 catalog...")
            if before != after:
                print(f"  movies.json 条目数变化 ({before} → {after})，重建 catalog.json...")
                import subprocess as sp
                sp.run([sys.executable, str(ROOT / "scripts" / "build_catalog.py")], cwd=str(ROOT), check=True)
                run_git("add", "data/catalog.json", check=False)
                run_git("commit", "-m", f"auto sync: rebuild catalog after pull {datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}", check=False)
                print("  ✅ catalog 重建完成")
            else:
                print("  条目数未变化，跳过 catalog 重建")

            # ---- 第 5 步：push 回去 ----
            print("\n[5/5] push 回远端...")
            run_git("push", "origin", "main", check=True)
            print("  ✅ push 完成")
    else:
        # 双方分叉
        print("  ⚠️  本地与远端已分叉，执行 merge（-X ours 本地优先）")
        if dry:
            print("  [DRY-RUN] 跳过 merge")
        else:
            before = count_items()
            run_git("pull", "origin", "main", "--no-rebase", "-X", "ours", check=True)
            after = count_items()
            print(f"  merge 完成: {before} → {after} 条")

            if before != after:
                print(f"  条目数变化，重建 catalog.json...")
                import subprocess as sp
                sp.run([sys.executable, str(ROOT / "scripts" / "build_catalog.py")], cwd=str(ROOT), check=True)
                run_git("add", "data/catalog.json", check=False)
                run_git("commit", "-m", f"auto sync: rebuild catalog after merge {datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}", check=False)

            print("\n[5/5] push 回远端...")
            run_git("push", "origin", "main", check=True)
            print("  ✅ push 完成")

    print("\n" + "=" * 60)
    print(f"  同步完成！movies.json 条目数: {count_items()}")
    print("=" * 60)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
