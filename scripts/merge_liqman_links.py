#!/usr/bin/env python3
"""合并 liqman/ltx-catalogue 快照中「本地缺失」的链接（只处理带 links 的部分）。

严格不覆盖：
  * 本地没有的条目 -> 整条新增（元数据来自 CSV）
  * 本地已有的条目 -> 只往 links 末尾追加上游独有的链接
无链接的 code 不在此脚本处理（交给 ltx_claim 账号池领取）。

用法：
  python scripts/merge_liqman_links.py --csv <path> --dry-run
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
SEP = " | "

KEY_ORDER = [
    "code", "title", "title_zh", "actors", "date", "maker", "cover", "url",
    "score", "votes", "pending", "shot", "missing", "waiting", "added_at",
    "director", "genres", "subtitle", "link", "hasLink", "linkId", "linkName",
    "linkPending", "linkType", "links", "pending_links", "resources", "size",
    "rawScore", "comments", "people", "likers", "lists",
]


def norm_code(value) -> str:
    """归一化番号：去非字母数字、转大写、去数字段前导零、去厂商数字前缀。

    CSV 里的 300MAAN-496 / 200GANA-873 / 259LUXU-971 / 390JAC-135 与库内的
    MAAN-496 / GANA-873 / LUXU-971 / JAC-135 是同一部片，前缀是发行商编号，
    不处理会产生 duplicate_fingerprint。
    """
    s = "".join(ch for ch in str(value or "").upper() if ch.isalnum())
    s = re.sub(r"^\d{3}(?=[A-Z])", "", s)
    m = re.match(r"^([A-Z]+)0*(\d+)$", s)
    return m.group(1) + m.group(2) if m else s


def link_fp(link: str) -> str:
    """链接指纹：magnet 取 btih，ed2k 取文件哈希，用于跨番号识别同一资源。"""
    link = str(link or "").strip()
    if link.startswith("magnet:"):
        m = re.search(r"btih:([0-9a-fA-F]{40})", link)
        return "bt:" + m.group(1).lower() if m else ""
    if link.startswith("ed2k://"):
        parts = link.split("|")
        return "ed2k:" + parts[4].lower() if len(parts) > 4 else ""
    return ""


def proxify_cover(url: str) -> str:
    url = (url or "").strip()
    if not url or url.startswith("/api/img?"):
        return url
    if not url.startswith(("http://", "https://")):
        return ""
    return "/api/img?w=360&h=500&u=" + quote(url, safe="")


def split_links(raw: str) -> list[str]:
    return [x.strip() for x in str(raw or "").split(SEP) if x.strip()]


def ed2k_size(link: str) -> int:
    if link.startswith("ed2k://"):
        try:
            return int(link.split("|")[3])
        except (IndexError, ValueError):
            return 0
    return 0


def build_item(row: dict) -> dict:
    links = split_links(row.get("links"))
    primary = links[0] if links else ""
    try:
        score = float(row.get("score") or 0)
    except ValueError:
        score = 0.0
    try:
        votes = int(float(row.get("votes") or 0))
    except ValueError:
        votes = 0
    actors = [s.strip() for s in str(row.get("actors") or "").split(SEP) if s.strip()]
    date = (row.get("date") or "").strip()
    if date == "0000-00-00":
        date = ""
    item = {
        "code": (row.get("code") or "").strip(),
        "title": (row.get("title") or "").strip(),
        "title_zh": (row.get("title_zh") or "").strip(),
        "actors": actors,
        "date": date,
        "maker": (row.get("maker") or "").strip(),
        "cover": proxify_cover(row.get("cover") or ""),
        "url": (row.get("url") or "").strip(),
        "score": score,
        "votes": votes,
        "pending": None,
        "shot": proxify_cover(row.get("shot") or "") if str(row.get("shot") or "").startswith("http") else "",
        "missing": None,
        "waiting": None,
        "added_at": 0,
        "director": (row.get("director") or "").strip(),
        "genres": [],
        "subtitle": "",
        "link": primary,
        "hasLink": bool(primary),
        "linkId": "",
        "linkName": "",
        "linkPending": False,
        "linkType": "magnet" if primary.startswith("magnet:") else ("ed2k" if primary.startswith("ed2k://") else ""),
        "links": links,
        "pending_links": [],
        "resources": [],
        "size": ed2k_size(primary),
        "rawScore": score,
        "comments": 0,
        "people": 0,
        "likers": 0,
        "lists": 0,
    }
    return {k: item[k] for k in KEY_ORDER if k in item}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", required=True)
    ap.add_argument("--data", default=str(DATA))
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    data_path = Path(args.data)
    csv_path = Path(args.csv)
    if not csv_path.exists():
        sys.exit(f"CSV 不存在: {csv_path}")

    with csv_path.open(encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    loc = json.loads(data_path.read_text(encoding="utf-8"))
    items = loc.get("items") or []

    loc_map = {}
    fp_map = {}
    for x in items:
        k = norm_code(x.get("code"))
        if k:
            loc_map.setdefault(k, x)
        for l in (x.get("links") or []):
            fp = link_fp(str(l))
            if fp:
                fp_map.setdefault(fp, x)
        fp = link_fp(str(x.get("link") or ""))
        if fp:
            fp_map.setdefault(fp, x)

    to_add, to_extend = [], []
    details = []
    for r in rows:
        k = norm_code(r.get("code"))
        if not k:
            continue
        cl = split_links(r.get("links"))
        if not cl:
            continue          # 无链接交给 claim，不在这里处理
        tgt = loc_map.get(k)
        if tgt is None:
            # 番号对不上时用链接指纹兜底：同资源不同番号写法（含厂商前缀）
            for l in cl:
                fp = link_fp(l)
                if fp and fp in fp_map:
                    tgt = fp_map[fp]
                    details.append(f"FP    {r.get('code')} -> {tgt.get('code')}")
                    break
            to_add.append(build_item(r))
            details.append(f"ADD   {r.get('code')}  links={len(cl)}")
            continue
        ll = [str(x).strip() for x in (tgt.get("links") or []) if str(x).strip()]
        cl_extra = [x for x in cl if x not in set(ll)]
        # 该资源若已被别的条目占用（库里存在 LUXU-491 与 259LUXU-491 这类重复条目），
        # 再补一次会触发 duplicate_download_fingerprint，必须跳过。
        extra = [
            x for x in cl_extra
            if not (link_fp(x) and link_fp(x) in fp_map and fp_map[link_fp(x)] is not tgt)
        ]
        if extra:
            to_extend.append((tgt, extra))
            details.append(f"PATCH {r.get('code')}  +{len(extra)}")

    print(json.dumps({
        "csv_rows": len(rows),
        "will_append_items": len(to_add),
        "will_extend_links": len(to_extend),
        "items_before": len(items),
        "items_after": len(items) + len(to_add),
        "dry_run": args.dry_run,
    }, ensure_ascii=False, indent=1))
    if args.dry_run:
        print("\n".join(details))
        return 0

    if not to_add and not to_extend:
        return 0

    backup = data_path.with_suffix(".json.bak")
    shutil.copy2(data_path, backup)

    for tgt, extra in to_extend:
        tgt["links"] = list(tgt.get("links") or []) + extra
        if not str(tgt.get("link") or "").strip():
            tgt["link"] = extra[0]
            tgt["hasLink"] = True
            tgt["linkType"] = "magnet" if extra[0].startswith("magnet:") else "ed2k"

    loc["items"] = items + to_add
    loc["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    tmp = data_path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(loc, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    os.replace(tmp, data_path)
    print(f"已写入 {data_path}（备份: {backup}）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
