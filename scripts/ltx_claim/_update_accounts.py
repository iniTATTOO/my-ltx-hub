#!/usr/bin/env python3
"""
读取 GUI 导出的 txt 文件，更新 accounts.json。
用法: python _update_accounts.py <txt文件路径或目录>

- 单个 txt: 更新共享 cf_clearance + 该账号独立 cookie
- 目录: 批量更新目录下所有 txt
"""
import sys
import json
import re
from pathlib import Path

REPO = Path(r"E:\git\my-ltx-hub")
ACCOUNTS = REPO / "accounts.json"


def parse_txt(path: Path) -> dict:
    text = path.read_text(encoding="utf-8", errors="replace")
    data = {}
    for line in text.splitlines():
        m = re.match(r"^([a-z_]+)\s*:\s*(.*)$", line.strip())
        if m:
            data[m.group(1)] = m.group(2).strip()
    return data


def update(txt_path: Path, acc: dict) -> str:
    data = parse_txt(txt_path)
    email = data.get("email", "")
    if not email:
        return f"跳过 {txt_path.name}: 无 email"

    # 共享 cookie（浏览器/IP 级）
    shared_parts = []
    for k in ("cf_clearance", "ltx_c", "ltx_crypto"):
        v = data.get(k, "")
        if v and v != "(缺失)":
            shared_parts.append(f"{k}={v}")
    if shared_parts:
        acc["verified_cookie"] = "; ".join(shared_parts)

    # 账号独立 cookie
    acc_parts = []
    for k in ("ltx_pass", "ltx_u"):
        v = data.get(k, "")
        if v and v != "(缺失)":
            acc_parts.append(f"{k}={v}")
    acc_cookie = "; ".join(acc_parts) if acc_parts else None

    # 找到对应账号
    for u in acc["accounts"]:
        if u["email"] == email:
            if acc_cookie:
                u["cookie"] = acc_cookie
            q = data.get("quota_used", "")
            return f"✓ {email}: cookie已更新 ({len(acc_cookie or '')} chars, 配额 {q})"
    return f"✗ {email}: 在 accounts.json 中未找到"


def main():
    target = Path(sys.argv[1])
    acc = json.loads(ACCOUNTS.read_text(encoding="utf-8"))

    if target.is_dir():
        txts = sorted(target.glob("*.txt"))
        print(f"批量更新目录: {target} ({len(txts)} 个文件)")
        results = []
        for t in txts:
            results.append(update(t, acc))
        for r in results:
            print(f"  {r}")
    else:
        r = update(target, acc)
        print(r)

    ACCOUNTS.write_text(json.dumps(acc, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\naccounts.json 已保存 ({len(acc['accounts'])} 个账号)")


if __name__ == "__main__":
    main()
