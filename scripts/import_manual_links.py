#!/usr/bin/env python3
"""把人工提供的 code->link 清单导入 movies.json（归一化去重，不覆盖已有条目）。

规则：
  * 归一化 code 已在库中 -> 跳过（不覆盖、不改链接）
  * 不在库中 -> 新增一条，只填 code / link / links / linkType / hasLink 等必要字段
  * pending / waiting / missing 保持 null（与既有约定一致）
  * 写盘前备份、临时文件原子替换

用法：
  python scripts/import_manual_links.py --csv <path> --dry-run
"""
from __future__ import annotations

import argparse
import csv
import io
import json
import os
import re
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data" / "movies.json"

KEY_ORDER = [
    "code", "title", "title_zh", "actors", "date", "maker", "cover", "url",
    "score", "votes", "pending", "shot", "missing", "waiting", "added_at",
    "director", "genres", "subtitle", "link", "hasLink", "linkId", "linkName",
    "linkPending", "linkType", "links", "pending_links", "resources", "size",
    "rawScore", "comments", "people", "likers", "lists",
]


def norm_code(value) -> str:
    """与 merge_liqman_links.py 一致：去非字母数字、去厂商数字前缀、去数字段前导零。"""
    s = "".join(ch for ch in str(value or "").upper() if ch.isalnum())
    s = re.sub(r"^\d{3}(?=[A-Z])", "", s)
    m = re.match(r"^([A-Z]+)0*(\d+)$", s)
    return m.group(1) + m.group(2) if m else s


def link_fp(link: str) -> str:
    link = str(link or "").strip()
    if link.startswith("magnet:"):
        m = re.search(r"btih:([0-9a-fA-F]{40})", link)
        return "bt:" + m.group(1).lower() if m else ""
    if link.startswith("ed2k://"):
        parts = link.split("|")
        return "ed2k:" + parts[4].lower() if len(parts) > 4 else ""
    return ""


def read_csv(path: Path) -> list[dict]:
    raw = path.read_bytes()
    for enc in ("utf-8-sig", "gbk", "utf-8"):
        try:
            return list(csv.DictReader(io.StringIO(raw.decode(enc))))
        except UnicodeDecodeError:
            continue
    raise SystemExit(f"无法解码: {path}")


def build_item(code: str, link: str) -> dict:
    item = {
        "code": code,
        "title": "",
        "title_zh": "",
        "actors": [],
        "date": "",
        "maker": "",
        "cover": "",
        "url": "",
        "score": 0,
        "votes": 0,
        "pending": None,
        "shot": "",
        "missing": None,
        "waiting": None,
        "added_at": int(datetime.now(timezone.utc).timestamp() * 1000),
        "director": "",
        "genres": [],
        "subtitle": "",
        "link": link,
        "hasLink": True,
        "linkId": "",
        "linkName": "",
        "linkPending": False,
        "linkType": "magnet" if link.startswith("magnet:") else ("ed2k" if link.startswith("ed2k://") else ""),
        "links": [link],
        "pending_links": [],
        "resources": [],
        "size": 0,
        "rawScore": 0,
        "comments": 0,
        "people": 0,
        "likers": 0,
        "lists": 0,
    }
    return {k: item[k] for k in KEY_ORDER}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", required=True)
    ap.add_argument("--data", default=str(DATA))
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    rows = read_csv(Path(args.csv))
    supply = []
    seen = set()
    dup_in_file = 0
    for r in rows:
        code = (r.get("code") or "").strip()
        link = (r.get("link") or "").strip()
        if not code or not link:
            continue
        k = norm_code(code)
        if k in seen:
            dup_in_file += 1
            continue
        seen.add(k)
        supply.append((code, link))

    data_path = Path(args.data)
    loc = json.loads(data_path.read_text(encoding="utf-8"))
    items = loc.get("items") or []

    code_set = {norm_code(x.get("code")) for x in items if x.get("code")}
    fp_set = set()
    for x in items:
        for l in (x.get("links") or []):
            fp = link_fp(str(l))
            if fp:
                fp_set.add(fp)
        fp = link_fp(str(x.get("link") or ""))
        if fp:
            fp_set.add(fp)

    to_add, skip_code, skip_fp = [], [], []
    for code, link in supply:
        k = norm_code(code)
        fp = link_fp(link)
        if k in code_set:
            skip_code.append(code)
            continue
        if fp and fp in fp_set:
            skip_fp.append(code)
            continue
        to_add.append(build_item(code, link))
        code_set.add(k)
        if fp:
            fp_set.add(fp)

    print(json.dumps({
        "input_rows": len(rows),
        "valid_pairs": len(supply),
        "duplicate_in_file": dup_in_file,
        "skipped_code_exists": len(skip_code),
        "skipped_link_exists": len(skip_fp),
        "will_add": len(to_add),
        "items_before": len(items),
        "items_after": len(items) + len(to_add),
        "dry_run": args.dry_run,
        "skipped_sample": skip_code[:8] + skip_fp[:8],
    }, ensure_ascii=False, indent=1))

    if args.dry_run or not to_add:
        return 0

    backup = data_path.with_suffix(".json.bak")
    shutil.copy2(data_path, backup)
    loc["items"] = items + to_add
    loc["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    tmp = data_path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(loc, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    os.replace(tmp, data_path)
    print(f"已写入 {data_path}（备份: {backup}）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
