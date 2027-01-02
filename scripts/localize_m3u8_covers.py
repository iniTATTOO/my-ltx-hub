#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 m3u8 条目的封面下载到站内 covers/ 目录。

为什么需要这一步：
  hsck 图床是裸 IP + 8443（https://23.225.11.173:8443/...），Cloudflare Workers
  取不到它（/api/img 代理直接 502），只能让浏览器直连；但部分网络环境下直连
  同样会白屏。下载成本地静态文件后封面与站点同源，不再受图床可用性和用户网络
  影响，也不会因为源站改路径而整批失效。

用法：
  python scripts/localize_m3u8_covers.py                 # 处理 movies.json 里所有外部图床封面
  python scripts/localize_m3u8_covers.py --csv <path>    # 只处理指定 CSV（爬虫产物）
  python scripts/localize_m3u8_covers.py --dry-run       # 只统计不下载
  python scripts/localize_m3u8_covers.py --workers 8

失败条目会以 code + url 的形式打印出来，方便换网络后重跑；已存在的文件自动跳过。
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import ssl
import subprocess
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

try:
    import requests
except ImportError:  # 环境里没装 requests 时退回 urllib
    requests = None

try:
    from urllib3 import disable_warnings
    from urllib3.exceptions import InsecureRequestWarning

    disable_warnings(InsecureRequestWarning)
except Exception:
    pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
COVERS = os.path.join(ROOT, "covers")
MOVIES = os.path.join(ROOT, "data", "movies.json")
# 只有指向这个图床的封面才需要本地化，其余（jdbstatic / dmm 等）保持走 /api/img 代理
HOST_MARK = "23.225.11.173"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
SSL_CTX = ssl._create_unverified_context()  # 图床是自签/裸 IP，校验证书会直接失败


def is_remote(cover):
    return HOST_MARK in str(cover or "")


def target_path(code):
    safe = "".join(ch for ch in str(code or "") if ch.isalnum() or ch in "-_")
    return os.path.join(COVERS, safe + ".jpg")


def download(url, path, retries=3):
    """用 curl 下载。

    图床（裸 IP + 8443）的 TLS 实现与 Python 的 OpenSSL 不兼容，requests / urllib
    都会抛 SSLError: UNEXPECTED_EOF_WHILE_READING，而 curl 的 TLS 栈能正常握手，
    所以统一走 curl.exe，不要换回 requests。
    """
    if os.path.exists(path) and os.path.getsize(path) > 512:
        return "skip"
    for i in range(retries):
        tmp = path + ".tmp"
        try:
            r = subprocess.run(
                ["curl.exe", "-sS", "-k", "-o", tmp, "-w", "%{http_code}",
                 "--max-time", "40", "-A", UA, url],
                capture_output=True, text=True, timeout=70)
            code = (r.stdout or "").strip()
            if code == "200" and os.path.exists(tmp) and os.path.getsize(tmp) > 512:
                with open(tmp, "rb") as fh:
                    head = fh.read(2)
                if head == b"\xff\xd8":
                    os.replace(tmp, path)
                    return "ok"
            if os.path.exists(tmp):
                os.remove(tmp)
        except Exception:
            if os.path.exists(tmp):
                try:
                    os.remove(tmp)
                except OSError:
                    pass
        time.sleep(1 + i)
    return "fail"


def collect_from_csv(path):
    with open(path, encoding="utf-8-sig") as fh:
        rows = list(csv.DictReader(fh))
    return [(r.get("code"), r.get("cover")) for r in rows if is_remote(r.get("cover"))]


def collect_from_movies():
    with open(MOVIES, encoding="utf-8") as fh:
        doc = json.load(fh)
    items = doc if isinstance(doc, list) else doc.get("items", [])
    return [(i.get("code"), i.get("cover")) for i in items if is_remote(i.get("cover"))]


def main(argv=None):
    ap = argparse.ArgumentParser(description="下载 m3u8 封面到站内 covers/")
    ap.add_argument("--csv", default="", help="只处理指定 CSV；缺省读 movies.json")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--workers", type=int, default=8)
    args = ap.parse_args(argv)

    os.makedirs(COVERS, exist_ok=True)
    pairs = collect_from_csv(args.csv) if args.csv else collect_from_movies()
    pairs = [(c, u) for c, u in pairs if c and u]
    print("待处理 %d 条（cover 指向 %s）" % (len(pairs), HOST_MARK), flush=True)
    if args.dry_run or not pairs:
        return 0

    stats = {"ok": 0, "skip": 0, "fail": 0}
    failed = []
    with ThreadPoolExecutor(max_workers=max(1, min(args.workers, 12))) as ex:
        futs = {ex.submit(download, u, target_path(c)): (c, u) for c, u in pairs}
        done = 0
        for fut in as_completed(futs):
            code, url = futs[fut]
            try:
                res = fut.result()
            except Exception:
                res = "fail"
            stats[res] += 1
            if res == "fail":
                failed.append((code, url))
            done += 1
            if done % 50 == 0:
                print("progress %d/%d %s" % (done, len(pairs), stats), flush=True)

    print("完成：新增 %d / 跳过 %d / 失败 %d" % (stats["ok"], stats["skip"], stats["fail"]), flush=True)
    for code, url in failed:
        print("FAIL %s %s" % (code, url), flush=True)
    return 0 if not failed else 1


if __name__ == "__main__":
    raise SystemExit(main())
