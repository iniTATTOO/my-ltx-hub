#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""从 data/movies.json 生成 rss.xml（最新磁力作品）。

RSS 条目的 <link> 和 <enclosure> 直接使用 magnet URI，供 qBittorrent 的
RSS 订阅和「RSS 下载器」自动下载规则使用。
只依赖 Python 标准库，不访问网络。

用法:
    python scripts/gen_rss.py

环境变量:
    LTX_RSS_LIMIT   最多输出多少条（默认 100）
"""

import html
import json
import os
import urllib.parse
from datetime import datetime, timezone
from email.utils import format_datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_FILE = os.path.join(ROOT, "data", "movies.json")
OUT_FILE = os.path.join(ROOT, "rss.xml")
SITE = "https://msinc-ltx-hub.pages.dev/"
SITE_NAME = "Jasna-LTX 资源库"
DEFAULT_LIMIT = 100


def get_limit():
    try:
        return max(1, int(os.environ.get("LTX_RSS_LIMIT", DEFAULT_LIMIT)))
    except ValueError:
        return DEFAULT_LIMIT


def esc(value):
    return html.escape("" if value is None else str(value), quote=True)


def rfc822(ms, default=""):
    try:
        return format_datetime(
            datetime.fromtimestamp(int(ms) / 1000, tz=timezone.utc), usegmt=True
        )
    except (TypeError, ValueError, OverflowError, OSError):
        return default


def parse_dn(link):
    try:
        values = urllib.parse.parse_qs(urllib.parse.urlparse(link).query).get("dn") or []
        return values[0].strip() if values else ""
    except Exception:
        return ""


def day_of(ms):
    try:
        return datetime.fromtimestamp(int(ms) / 1000, tz=timezone.utc).strftime("%Y-%m-%d")
    except (TypeError, ValueError, OverflowError, OSError):
        return ""


def main():
    with open(DATA_FILE, "r", encoding="utf-8") as f:
        data = json.load(f)

    items = data.get("items") or []
    magnets = [
        it
        for it in items
        if isinstance(it.get("link"), str) and it["link"].startswith("magnet:?")
    ]
    magnets.sort(
        key=lambda it: (it.get("added_at") or 0, str(it.get("code") or "")),
        reverse=True,
    )
    magnets = magnets[: get_limit()]

    updated_at = data.get("updated_at") or ""
    try:
        build_dt = datetime.fromisoformat(str(updated_at).replace("Z", "+00:00"))
        if build_dt.tzinfo is None:
            build_dt = build_dt.replace(tzinfo=timezone.utc)
        build_date = format_datetime(build_dt.astimezone(timezone.utc), usegmt=True)
    except ValueError:
        build_date = format_datetime(datetime.now(timezone.utc), usegmt=True)

    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
        "  <channel>",
        f"    <title>{esc(SITE_NAME + ' · 最新磁力')}</title>",
        f"    <link>{esc(SITE)}</link>",
        "    <description>msinc-ltx-hub 最新入库的磁力（magnet）作品，供 qBittorrent RSS 订阅与自动下载。</description>",
        "    <language>zh-CN</language>",
        f"    <lastBuildDate>{esc(build_date)}</lastBuildDate>",
        "    <ttl>30</ttl>",
        f'    <atom:link href="{esc(SITE + "rss.xml")}" rel="self" type="application/rss+xml" />',
    ]

    for it in magnets:
        code = str(it.get("code") or "")
        link = str(it.get("link") or "")
        title = parse_dn(link) or ("[%s] %s" % (code, it.get("title_zh") or it.get("title") or "")).strip()
        pub = rfc822(it.get("added_at"), build_date)
        actors = it.get("actors") if isinstance(it.get("actors"), list) else []
        desc_lines = [
            "番号：" + code,
            "标题：" + str(it.get("title_zh") or it.get("title") or ""),
        ]
        if actors:
            desc_lines.append("女优：" + "、".join(str(a) for a in actors))
        if it.get("date"):
            desc_lines.append("发行：" + str(it.get("date")))
        if it.get("maker"):
            desc_lines.append("片商：" + str(it.get("maker")))
        if day_of(it.get("added_at")):
            desc_lines.append("入库：" + day_of(it.get("added_at")))
        desc_lines.append("站内：" + SITE)

        lines += [
            "    <item>",
            f"      <title>{esc(title)}</title>",
            f"      <link>{esc(link)}</link>",
            f'      <guid isPermaLink="false">ltx-{esc(code)}</guid>',
            f"      <pubDate>{esc(pub)}</pubDate>",
            f"      <description>{esc(chr(10).join(desc_lines))}</description>",
            f'      <enclosure url="{esc(link)}" type="application/x-bittorrent" length="0" />',
            "    </item>",
        ]

    lines += ["  </channel>", "</rss>", ""]
    xml = "\n".join(lines)

    with open(OUT_FILE, "w", encoding="utf-8", newline="\n") as f:
        f.write(xml)

    print(
        "Wrote %s: %d items, %d bytes (data updated_at=%s)"
        % (OUT_FILE, len(magnets), os.path.getsize(OUT_FILE), updated_at)
    )


if __name__ == "__main__":
    main()
