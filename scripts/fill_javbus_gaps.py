#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fill missing metadata of existing LTX items from JavBus detail pages.

JavDB search is guest-rate-limited and some catalogue items only have a JavBus
URL (no JavDB video id / cover), so JavBus is a useful independent metadata
channel. Detail pages give categories, actors, maker, director, date and cover.
Only EMPTY fields are filled; existing values are never overwritten and no new
works are added. Parsed pages are cached in data/javbus-gap-cache.json.

Usage:
  python scripts/fill_javbus_gaps.py --limit 200 --budget 240 --gap 0.5
"""
from __future__ import annotations

import argparse
import html as htmllib
import json
import os
import re
import subprocess
import sys
import time
import unicodedata
import urllib.parse
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data", "movies.json")
CACHE = os.path.join(ROOT, "data", "javbus-gap-cache.json")
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/126.0 Safari/537.36")
BASE = "https://www.javbus.com"
RE_TAG = re.compile(r"<[^>]+>")
RE_WS = re.compile(r"[\s　]+")

# JavBus uses a mix of traditional/simplified Chinese and a few labels that
# differ from JavDB's category names. Map only clear synonyms to official codes.
LABEL_ALIASES = {
    "紧缚": "c6=31",          # 緊縛
    "纪录片": "c7=97",        # 紀錄片
    "アクメ・オーガズム": "c1=360",  # 絕頂高潮
    "成熟的女人": "c4=15",     # 熟女
    "打手槍": "c5=102",       # 手淫
    "偶像藝人": "c2=32",      # 偶像
    "通姦": "c1=51",          # 出軌
    "性奴": "c1=149",         # 奴隸
}


def clean_text(h):
    if not h:
        return ""
    t = RE_TAG.sub(" ", h)
    t = htmllib.unescape(t)
    return RE_WS.sub(" ", t).strip()


def norm_label(s):
    s = unicodedata.normalize("NFKC", clean_text(s or "")).lower()
    return re.sub(r"[\s\-_/・。、，,.!！?？:：;；「」『』()（）【】\[\]〜~…&＆×]", "", s)


def make_genre_map(genres):
    out = {}
    for code, val in (genres or {}).items():
        names = val if isinstance(val, list) else [val]
        for n in names:
            if isinstance(n, str) and n.strip():
                k = norm_label(n)
                if k and k not in out:
                    out[k] = code
        if isinstance(code, str) and code.strip():
            out.setdefault(norm_label(code), code)
    return out


def proxify(url, w=360, h=500):
    if not isinstance(url, str) or not url.strip():
        return ""
    url = url.strip()
    if url.startswith("/api/img?"):
        return url
    if not re.match(r"^https?://", url, re.I):
        return ""
    host = urllib.parse.urlparse(url).netloc.lower()
    if host in ("www.javbus.com", "javbus.com"):
        return "/api/img?w=%d&h=%d&u=%s" % (w, h, urllib.parse.quote(url, safe=""))
    return ""


def proxy_from_env():
    for key in ("JAVBUS_PROXY", "HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"):
        val = (os.environ.get(key) or "").strip()
        if val:
            return val
    return ""


def fetch_html(url, proxy=""):
    cmd = ["curl", "-sS", "-L", "-m", "30", "--compressed", "-A", UA,
           "-H", "Accept-Language: zh-CN,zh;q=0.9", "-H", "Accept: text/html,application/xhtml+xml"]
    if proxy:
        cmd += ["--proxy", proxy]
    cmd.append(url)
    r = subprocess.run(cmd, capture_output=True, timeout=45)
    if r.returncode != 0:
        raise RuntimeError("curl exit %s: %s" % (r.returncode, r.stderr.decode("utf-8", "ignore")[:120]))
    return r.stdout.decode("utf-8", "ignore")


def javbus_url(item):
    u = str(item.get("url") or "").strip()
    if "javbus.com" not in u:
        return ""
    p = urllib.parse.urlparse(u)
    path = p.path.rstrip("/")
    if not path or path == "/":
        return ""
    return BASE + path


def parse_detail(html):
    out = {"labels": [], "actors": []}
    m = re.search(r"識別碼:</span>\s*<span[^>]*>([^<]+)</span>", html)
    if m:
        out["code"] = clean_text(m.group(1)).upper()
    m = re.search(r"發行日期:</span>\s*([0-9]{4}-[0-9]{2}-[0-9]{2})", html)
    if m:
        out["date"] = m.group(1)
    m = re.search(r"製作商:</span>\s*<a[^>]*>([^<]+)</a>", html)
    if m:
        out["maker"] = clean_text(m.group(1))
    m = re.search(r"導演:</span>\s*<a[^>]*>([^<]+)</a>", html)
    if m:
        out["director"] = clean_text(m.group(1))
    actors = []
    for a in re.findall(r'<div class="star-name">\s*<a[^>]*>([^<]+)</a>', html):
        name = clean_text(a)
        if name and name not in actors:
            actors.append(name)
    out["actors"] = actors
    labels = []
    for label in re.findall(r'name="gr_sel"[^>]*><a[^>]*>([^<]+)</a>', html):
        label = htmllib.unescape(label).strip()
        if label and label not in labels:
            labels.append(label)
    out["labels"] = labels
    m = re.search(r'<a class="bigImage" href="([^"]+)"', html)
    if m:
        out["cover"] = urllib.parse.urljoin(BASE, htmllib.unescape(m.group(1)))
    m = re.search(r"<h3>(.*?)</h3>", html, re.S)
    if m:
        title = clean_text(m.group(1))
        code = out.get("code") or ""
        if code and title.upper().startswith(code):
            title = title[len(code):].strip()
        out["title"] = title
    return out


def is_blocked(html):
    if not html:
        return True
    low = html[:4000].lower()
    if "just a moment" in low or "cf-chl" in low or "access denied" in low:
        return True
    return "識別碼:" not in html and "识别码:" not in html


def score_gap(item):
    w = 0
    if not item.get("title"): w += 10
    if not item.get("date"): w += 7
    if not item.get("maker"): w += 5
    if not item.get("actors"): w += 6
    if not item.get("cover"): w += 6
    if not item.get("genres"): w += 2
    if not item.get("director"): w += 1
    return w


def apply_fields(item, d, genre_map, stats):
    changed = False
    for key in ("title", "date", "maker", "director"):
        val = d.get(key)
        if val and item.get(key) in (None, "", [], {}):
            item[key] = val
            stats[key] = stats.get(key, 0) + 1
            changed = True
    if d.get("actors") and not item.get("actors"):
        item["actors"] = d["actors"]
        stats["actors"] = stats.get("actors", 0) + 1
        changed = True
    if d.get("cover") and not item.get("cover"):
        cover = proxify(d["cover"], 360, 500) or d["cover"]
        item["cover"] = cover
        stats["cover"] = stats.get("cover", 0) + 1
        changed = True
    if not item.get("genres") and d.get("labels"):
        codes = []
        for label in d["labels"]:
            key = norm_label(label)
            code = genre_map.get(key) or LABEL_ALIASES.get(key)
            if code and code not in codes:
                codes.append(code)
        if codes:
            item["genres"] = codes
            stats["genres"] = stats.get("genres", 0) + 1
            changed = True
    return changed


def save_cache(cache):
    tmp = CACHE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(cache, f, ensure_ascii=False)
    os.replace(tmp, CACHE)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=120)
    ap.add_argument("--budget", type=float, default=240)
    ap.add_argument("--gap", type=float, default=0.6)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    proxy = proxy_from_env()
    data = json.load(open(DATA, encoding="utf-8-sig"))
    items = data.get("items") or []
    genre_map = make_genre_map(data.get("genres") or {})
    try:
        cache = json.load(open(CACHE, encoding="utf-8"))
        if not isinstance(cache, dict):
            cache = {}
    except Exception:
        cache = {}
    by_code = cache.setdefault("by_code", {})
    stats = {}
    changed_any = False
    targets = []
    for it in items:
        if not javbus_url(it):
            continue
        g = score_gap(it)
        if g > 0:
            targets.append((g, int(it.get("added_at") or 0), it))
    targets.sort(key=lambda x: (-x[0], -x[1], str(x[2].get("code") or "")))
    fetched = 0
    cached_hits = 0
    failed = 0
    t0 = time.time()
    for g, _, it in targets:
        code = str(it.get("code") or "").strip().upper()
        if not code:
            continue
        d = by_code.get(code)
        if isinstance(d, dict):
            cached_hits += 1
            if apply_fields(it, d, genre_map, stats):
                changed_any = True
    pending = []
    for g, _, it in targets:
        code = str(it.get("code") or "").strip().upper()
        if code and not isinstance(by_code.get(code), dict):
            pending.append((code, it))
    for code, it in pending:
        if fetched >= args.limit or time.time() - t0 > args.budget:
            break
        url = javbus_url(it)
        try:
            html = fetch_html(url, proxy)
            if is_blocked(html):
                failed += 1
                stats["_fetch_failed"] = stats.get("_fetch_failed", 0) + 1
                print("WARN blocked", code, len(html), flush=True)
                if failed >= 5:
                    break
                time.sleep(max(2.0, args.gap))
                continue
            failed = 0
            d = parse_detail(html)
            if not d.get("code"):
                failed += 1
                stats["_parse_failed"] = stats.get("_parse_failed", 0) + 1
                if failed >= 5:
                    break
                time.sleep(max(2.0, args.gap))
                continue
            by_code[code] = d
            fetched += 1
            if apply_fields(it, d, genre_map, stats):
                changed_any = True
            if fetched % 10 == 0:
                if not args.dry_run:
                    try:
                        save_cache(cache)
                    except Exception:
                        pass
                print("fetched", fetched, "cached_hits", cached_hits,
                      "elapsed %.0fs" % (time.time() - t0),
                      "stats", {k: v for k, v in stats.items() if not k.startswith("_")}, flush=True)
        except Exception as e:
            stats["_error"] = stats.get("_error", 0) + 1
            print("WARN", code, repr(e)[:120], flush=True)
            failed += 1
            if failed >= 5:
                break
        time.sleep(args.gap)
    if changed_any and not args.dry_run:
        data["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        tmp = DATA + ".tmp"
        with open(tmp, "w", encoding="utf-8", newline="\n") as f:
            json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
            f.write("\n")
        os.replace(tmp, DATA)
    if not args.dry_run:
        cache["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        save_cache(cache)
    print(json.dumps({"targets": len(targets), "fetched": fetched, "cached_hits": cached_hits,
                      "changed": changed_any, "stats": stats, "elapsed": round(time.time() - t0, 1)},
                     ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
