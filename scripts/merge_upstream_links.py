#!/usr/bin/env python3
"""把上游 msinc1228/my-ltx-hub 新增的 links 元数据合并进本地 movies.json。

严格原则（禁止覆盖）
--------------------
* 本地已有条目：**只往 links / pending_links 追加上游多出的链接**，
  其余任何字段（title/date/maker/actors/score/cover/link/...）一律不动。
* 本地没有的条目：整条从上游复制进来，但补齐缺失键、并把 cover 转成
  /api/img 代理格式（与库内口径一致）。
* 归一化 code 比对沿用 merge_hsck_m3u8 的规则（去非字母数字 + 数字段去前导零），
  避免 SPSF-079 / SPSF-79 这类补零差异造成的重复。
* 写盘前备份 movies.json，写盘用临时文件 + os.replace 原子替换。

用法
----
  python scripts/merge_upstream_links.py --dry-run
  python scripts/merge_upstream_links.py
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data" / "movies.json"
REMOTE = "msinc/main"

# 与 movies.json 现有条目保持一致的键序
KEY_ORDER = [
    "code", "title", "title_zh", "actors", "date", "maker", "cover", "url",
    "score", "votes", "pending", "shot", "missing", "waiting", "added_at",
    "director", "genres", "subtitle", "link", "hasLink", "linkId", "linkName",
    "linkPending", "linkType", "links", "pending_links", "resources", "size",
    "rawScore", "comments", "people", "likers", "lists",
]


def norm_code(value) -> str:
    s = "".join(ch for ch in str(value or "").upper() if ch.isalnum())
    m = re.match(r"^([A-Z]+)0*(\d+)$", s)
    return m.group(1) + m.group(2) if m else s


def proxify_cover(url: str) -> str:
    url = (url or "").strip()
    if not url or url.startswith("/api/img?"):
        return url
    if not url.startswith(("http://", "https://")):
        return ""
    return "/api/img?w=360&h=500&u=" + quote(url, safe="")


def git_show(path: str) -> bytes:
    r = subprocess.run(["git", "show", f"{REMOTE}:{path}"], cwd=str(ROOT), capture_output=True)
    if r.returncode != 0:
        raise SystemExit(f"git show 失败: {r.stderr.decode('utf-8', 'ignore')[:300]}")
    return r.stdout


def normalize_new_item(src: dict) -> dict:
    """整条新增时，按本地键序重排并补齐缺失键；cover 转代理。"""
    item = {}
    for k in KEY_ORDER:
        item[k] = src.get(k)
    # 上游可能带本地没有的键，保留以免丢信息
    for k, v in src.items():
        if k not in item:
            item[k] = v
    item["cover"] = proxify_cover(item.get("cover") or "")
    if not isinstance(item.get("links"), list):
        item["links"] = []
    if not isinstance(item.get("pending_links"), list):
        item["pending_links"] = []
    if not isinstance(item.get("resources"), list):
        item["resources"] = []
    if not isinstance(item.get("actors"), list):
        item["actors"] = []
    if not isinstance(item.get("genres"), list):
        item["genres"] = []
    return item


def main() -> int:
    ap = argparse.ArgumentParser(description="合并上游新增 links 到本地 movies.json")
    ap.add_argument("--data", default=str(DATA))
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--verbose", action="store_true", help="打印每一条明细")
    args = ap.parse_args()

    data_path = Path(args.data)
    up = json.loads(git_show("data/movies.json").decode("utf-8-sig"))
    loc = json.loads(data_path.read_text(encoding="utf-8"))

    items = loc.get("items") or []
    loc_map = {}
    for x in items:
        k = norm_code(x.get("code"))
        if k:
            loc_map.setdefault(k, x)

    to_add: list[dict] = []
    to_extend: list[tuple[dict, list[str]]] = []
    details: list[str] = []

    for u in up.get("items") or []:
        k = norm_code(u.get("code"))
        if not k:
            continue
        ul = [str(x).strip() for x in (u.get("links") or []) if str(x).strip()]
        target = loc_map.get(k)
        if target is None:
            if ul:
                to_add.append(normalize_new_item(u))
                details.append(f"ADD   {u.get('code')}  links={len(ul)}")
            continue
        if not ul:
            continue
        ll = [str(x).strip() for x in (target.get("links") or []) if str(x).strip()]
        extra = [x for x in ul if x not in set(ll)]
        if extra:
            to_extend.append((target, extra))
            details.append(f"PATCH {u.get('code')}  追加 {len(extra)} 条链接")

    print(json.dumps({
        "upstream_items": len(up.get("items") or []),
        "local_items": len(items),
        "will_append_items": len(to_add),
        "will_extend_links": len(to_extend),
        "links_to_add_total": sum(len(e) for _, e in to_extend),
        "items_after": len(items) + len(to_add),
        "dry_run": args.dry_run,
    }, ensure_ascii=False, indent=1))

    if args.verbose or args.dry_run:
        print("\n".join(details))

    if args.dry_run or (not to_add and not to_extend):
        return 0

    backup = data_path.with_suffix(".json.bak")
    shutil.copy2(data_path, backup)

    for target, extra in to_extend:
        target["links"] = list(target.get("links") or []) + extra
        # 主链接若为空则用第一条，已有一律不动
        if not str(target.get("link") or "").strip():
            target["link"] = extra[0]
            target["hasLink"] = True
            target["linkType"] = "magnet" if extra[0].startswith("magnet:") else "ed2k"

    loc["items"] = items + to_add
    loc["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    tmp = data_path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(loc, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    os.replace(tmp, data_path)
    print(f"已写入 {data_path}（备份: {backup}）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
