#!/usr/bin/env python3
"""把 hsck 抓取到的 m3u8 条目合并进 data/movies.json。

输入是 hsck 项目的 CSV（34 列，列名与 movies.json 同口径），
输出是追加了 m3u8 条目的 movies.json。

合并规则
--------
* 按**归一化 code**（去掉所有非字母数字并转大写）去重，库里已有的直接跳过。
* `size` 写入 CSV 里的估算值（抽样分片码率 × 总时长，误差约 ±10~15%）；
  CSV 里没有值的写 0。
* `pending` / `waiting` / `missing` 统一写 **None**（JSON null）。库里现有
  5513 条本来就是 null，口径一致。
* 描述性字段（date / maker / actors / genres / score ...）一律留空，
  交给 fill_javdb_gaps.py 与 fill_javbus_gaps.py 后续补全。
* `cover` 转成 /api/img 代理地址：原站封面在外站，直链会被浏览器拦截。
* `linkType` 固定为 "m3u8"，链接经 /api/m3u8 端点下发，不落公开静态文件。

用法
----
  python scripts/merge_hsck_m3u8.py --dry-run        # 只看统计，不写盘
  python scripts/merge_hsck_m3u8.py                  # 自动找 hsck 最新 CSV
  python scripts/merge_hsck_m3u8.py --csv <路径>
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import re
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data" / "movies.json"
COVERS_DIR = ROOT / "covers"
HSCK_OUTPUT = Path(r"E:\git\hsck\output")


def norm_code(value) -> str:
    """归一化番号：去非字母数字、转大写、数字段去前导零。

    只去横线是不够的：SPSF-079 与 SPSF-79 是同一部，但 "SPSF079" != "SPSF79"，
    会把重复条目放进库里（audit_catalog 会报 duplicate_code）。
    """
    s = "".join(ch for ch in str(value or "").upper() if ch.isalnum())
    m = re.match(r"^([A-Z]+)0*(\d+)$", s)
    return m.group(1) + m.group(2) if m else s


def proxify_cover(url: str, code: str = "") -> str:
    """外站封面转成本站代理地址，避免浏览器直接加载被拦。

    hsck 图床是裸 IP + 8443，Cloudflare Workers 取不到它（实测 /api/img 返回 502），
    浏览器直连又会在部分网络下白屏。所以只要 covers/ 里已经有本地副本，就优先
    返回站内路径；没有副本时才退回源站直链。
    """
    url = (url or "").strip()
    if not url:
        return ""
    if url.startswith("/api/img?"):
        return url
    if not url.startswith(("http://", "https://")):
        return ""
    if "23.225.11.173" in url:
        if code:
            safe = "".join(ch for ch in str(code) if ch.isalnum() or ch in "-_")
            if safe and (COVERS_DIR / (safe + ".jpg")).exists():
                return "/covers/" + safe + ".jpg"
        return url
    return "/api/img?w=360&h=500&u=" + quote(url, safe="")


def build_item(row: dict) -> dict:
    """按 movies.json 现有条目的键序构造一条 m3u8 记录。"""
    code = (row.get("code") or "").strip()
    link = (row.get("link") or "").strip()
    try:
        size = int(float(row.get("size") or 0))
    except (TypeError, ValueError):
        size = 0
    try:
        added_at = int(float(row.get("added_at") or 0))
    except (TypeError, ValueError):
        added_at = 0
    return {
        "code": code,
        "title": (row.get("title") or "").strip(),
        "title_zh": "",
        "actors": [],
        "date": "",
        "maker": "",
        "cover": proxify_cover(row.get("cover") or "", code),
        "url": "",
        "score": 0.0,
        "votes": 0,
        "pending": None,
        "shot": "",
        "missing": None,
        "waiting": None,
        "added_at": added_at,
        "director": "",
        "genres": [],
        "subtitle": "",
        "link": link,
        "hasLink": True,
        "linkId": "",
        "linkName": (row.get("linkName") or "").strip(),
        "linkPending": False,
        "linkType": "m3u8",
        "links": [link],
        "pending_links": [],
        "resources": [],
        "size": size,
        "rawScore": 0.0,
        "comments": 0,
        "people": 0,
        "likers": 0,
        "lists": 0,
    }


def pick_csv(explicit: str | None) -> Path:
    if explicit:
        p = Path(explicit)
        if not p.exists():
            sys.exit(f"CSV 不存在: {p}")
        return p
    if not HSCK_OUTPUT.exists():
        sys.exit(f"找不到 hsck 输出目录: {HSCK_OUTPUT}")
    cands = sorted(HSCK_OUTPUT.glob("hsck_qp_new_*.csv"), key=lambda p: p.stat().st_mtime)
    if not cands:
        sys.exit(f"{HSCK_OUTPUT} 下没有 hsck_qp_new_*.csv")
    return cands[-1]


def main() -> int:
    ap = argparse.ArgumentParser(description="合并 hsck m3u8 条目进 movies.json")
    ap.add_argument("--csv", default=None, help="hsck 输出的 CSV，默认取 output 下最新一个")
    ap.add_argument("--data", default=str(DATA))
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    csv_path = pick_csv(args.csv)
    data_path = Path(args.data)
    with csv_path.open(encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))

    data = json.loads(data_path.read_text(encoding="utf-8"))
    items = data.get("items") or []
    if not isinstance(items, list):
        sys.exit("movies.json 没有 items 数组")

    have = {norm_code(x.get("code")) for x in items if x.get("code")}
    have.discard("")

    added, dup, bad = [], 0, 0
    for row in rows:
        code = (row.get("code") or "").strip()
        link = (row.get("link") or "").strip()
        if not code or not link:
            bad += 1
            continue
        ncode = norm_code(code)
        if ncode in have:
            dup += 1
            continue
        have.add(ncode)          # 同一批里也去重
        added.append(build_item(row))

    with_link = sum(1 for x in added if x["linkType"] == "m3u8")
    with_size = sum(1 for x in added if x["size"] > 0)
    total_size = sum(x["size"] for x in added)

    print(json.dumps({
        "csv": str(csv_path),
        "csv_rows": len(rows),
        "already_in_movies": dup,
        "invalid_rows": bad,
        "to_add": len(added),
        "with_m3u8_link": with_link,
        "with_size": with_size,
        "total_size_gb": round(total_size / 1024 ** 3, 2),
        "items_before": len(items),
        "items_after": len(items) + len(added),
        "dry_run": args.dry_run,
    }, ensure_ascii=False, indent=2))

    if args.dry_run or not added:
        return 0

    backup = data_path.with_suffix(".json.bak")
    shutil.copy2(data_path, backup)

    data["items"] = items + added
    data["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    tmp = data_path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    os.replace(tmp, data_path)
    print(f"已写入 {data_path}（备份: {backup}）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
