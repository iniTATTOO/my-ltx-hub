#!/usr/bin/env python3
"""导出 claim 剩余候选（原站查不到资源的 353 条）为 CSV，供人工核对。

数据来源与 claim 脚本一致：
  * liqman/ltx-catalogue 的 ltx_catalogue.csv（links 为空的 code）
  * 排除 movies.json 已有的、以及历史已领取的（ltx_claim_local 下的记录）

输出列：code, title, date, maker, actors, cover, csv_url, reason
"""
from __future__ import annotations

import csv
import json
import re
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CSV_URL = "https://raw.githubusercontent.com/liqman/ltx-catalogue/main/data/ltx_catalogue.csv"
SEP = " | "
OUT = ROOT / "data" / f"claim_remaining_{datetime.now():%Y%m%d_%H%M%S}.csv"


def norm_code(value) -> str:
    s = "".join(ch for ch in str(value or "").upper() if ch.isalnum())
    s = re.sub(r"^\d{3}(?=[A-Z])", "", s)
    m = re.match(r"^([A-Z]+)0*(\d+)$", s)
    return m.group(1) + m.group(2) if m else s


def split_links(raw: str) -> list[str]:
    return [x.strip() for x in str(raw or "").split(SEP) if x.strip()]


def main() -> int:
    # 1) 拉 CSV（优先本地缓存的 TEMP 副本，避免重复下载）
    import os
    cached = Path(os.environ.get("TEMP", ".")) / "ltx_catalogue.csv"
    if cached.exists() and cached.stat().st_size > 100_000:
        csv_path = cached
        print(f"[src] 使用本地缓存: {csv_path}")
    else:
        import urllib.request
        tmp = ROOT / "data" / "_ltx_catalogue.csv"
        print(f"[src] 下载: {CSV_URL}")
        urllib.request.urlretrieve(CSV_URL, tmp)
        csv_path = tmp

    with csv_path.open(encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    print(f"[src] CSV 行数: {len(rows)}")

    # 2) 本地已有 code
    movies = json.loads((ROOT / "data" / "movies.json").read_text(encoding="utf-8"))
    have = {norm_code(x.get("code")) for x in movies.get("items") or [] if x.get("code")}
    print(f"[src] movies.json 条目: {len(movies.get('items') or [])}")

    # 3) 历史已领取的 code（ltx_claim_local 下的 links CSV / 台账）
    done = set()
    for p in (ROOT / "ltx_claim_local").rglob("*"):
        if p.is_file() and p.suffix.lower() in (".csv", ".txt", ".json"):
            try:
                text = p.read_text(encoding="utf-8", errors="ignore")
            except OSError:
                continue
            for tok in re.findall(r"[A-Za-z]{2,7}-?\d{2,6}", text):
                done.add(norm_code(tok))
    print(f"[src] 历史台账 code: {len(done)}")

    # 4) 组装剩余候选：CSV 里 links 为空 + 不在 movies.json + 不在历史台账
    out_rows, seen = [], set()
    for r in rows:
        code = (r.get("code") or "").strip()
        k = norm_code(code)
        if not k or k in seen:
            continue
        if split_links(r.get("links")):
            continue
        if k in have or k in done:
            continue
        seen.add(k)
        out_rows.append({
            "code": code,
            "title": (r.get("title") or "").strip(),
            "date": (r.get("date") or "").strip(),
            "maker": (r.get("maker") or "").strip(),
            "actors": (r.get("actors") or "").strip(),
            "cover": (r.get("cover") or "").strip(),
            "csv_url": (r.get("url") or "").strip(),
            "reason": "原站 items_query 返回空，无可用资源",
        })

    if not out_rows:
        print("[out] 没有剩余候选")
        return 0

    with OUT.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["code", "title", "date", "maker", "actors", "cover", "csv_url", "reason"])
        w.writeheader()
        w.writerows(out_rows)

    print(f"[out] 已导出 {len(out_rows)} 条 -> {OUT}")
    print(f"[out] 有标题的: {sum(1 for x in out_rows if x['title'])}")
    print(f"[out] 有日期的: {sum(1 for x in out_rows if x['date'])}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
