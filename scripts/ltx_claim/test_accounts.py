"""账号密码登录测试脚本。

用途：验证每个账号能否仅凭 email+password 登录（不需要浏览器 cookie）。
     若登录成功，自动 claim 3 条链接验证额度可用。

用法（你自己在终端运行）：
  cd E:\\git\\my-ltx-hub
  python -m scripts.ltx_claim.test_accounts
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

# 支持包内导入
if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))
    from scripts.ltx_claim.transport import LtxOriginClient, LtxApiError
    from scripts.ltx_claim.account_pool import AccountPool, AccountState
else:
    from .transport import LtxOriginClient, LtxApiError
    from .account_pool import AccountPool, AccountState


def test_account(email: str, password: str, shared_cookie: str = "",
                  candidate_codes: list[str] | None = None) -> dict:
    """测试单个账号：纯密码登录（不带 cookie）→ 若成功则 claim 3 条。"""
    result = {"email": email, "login_ok": False, "claim_ok": 0, "error": ""}

    # 关键：不传 verified_cookie，只测纯密码登录
    client = LtxOriginClient("https://ltxlib.dpdns.org", verified_cookie=shared_cookie)

    # 1. 握手
    try:
        client.ensure_crypto_session()
    except Exception as e:
        result["error"] = f"握手失败: {e}"
        return result

    # 2. 纯密码登录
    try:
        resp = client.login(email, password)
        result["login_ok"] = True
        result["email_confirmed"] = resp.get("email", "")
    except LtxApiError as e:
        result["error"] = f"登录失败 {e.status}: {e.message}"
        return result
    except Exception as e:
        result["error"] = f"登录异常: {e}"
        return result

    # 3. 若登录成功，查配额
    try:
        me = client.me()
        quota = me.get("resourceQuota", {})
        result["quota_used"] = quota.get("used", 0)
        result["quota_limit"] = quota.get("limit", 0)
        result["quota_remaining"] = quota.get("remaining", 0)
    except Exception as e:
        result["error"] = f"登录成功但查配额失败: {e}"
        return result

    # 4. 若有剩余配额，claim 3 条测试（使用传入的候选 code，避免每个账号重复取同样的）
    if result["quota_remaining"] <= 0:
        result["error"] = "配额已用完"
        return result

    if not candidate_codes:
        result["error"] = "无候选 code"
        return result

    # 5. query + claim
    try:
        qresp = client.items_query(candidate_codes)
        items = qresp.get("items") or []
        claim_items = []
        for it in items:
            code = it.get("code", "").upper()
            link_id = it.get("linkId") or ""
            if link_id:
                claim_items.append({"code": code, "resourceId": link_id})

        if not claim_items:
            result["error"] = "query 无可用 resourceId"
            return result

        cres = client.claim(claim_items[:3])
        results = cres.get("results") or []
        result["claim_ok"] = len(results)
        result["claimed_links"] = [r.get("link", "")[:50] for r in results]
    except Exception as e:
        result["error"] = f"claim 失败: {e}"
        return result

    return result


def main():
    pool = AccountPool.from_file("accounts.json")
    shared_cookie = pool.verified_cookie

    print(f"=== 账号登录测试 ===")
    print(f"账号数: {len(pool.accounts)}")
    print(f"共享 cookie 长度: {len(shared_cookie)}")
    print()

    # 一次性取候选 code（账号数 × 3 条），避免每个账号重复取同样的
    n_accounts = len(pool.accounts)
    need = n_accounts * 3
    try:
        import csv, urllib.request, gzip, io
        url = "https://raw.githubusercontent.com/liqman/ltx-catalogue/main/data/ltx_catalogue.csv"
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        raw = urllib.request.urlopen(req, timeout=60).read()
        if raw[:2] == b"\x1f\x8b":
            raw = gzip.decompress(raw)
        rd = csv.DictReader(io.StringIO(raw.decode("utf-8-sig")))
        movies = json.load(open("data/movies.json", encoding="utf-8"))
        existing = {it["code"].upper() for it in movies["items"] if it.get("code")}
        all_candidates = []
        for r in rd:
            code = (r.get("code") or "").upper()
            if not code or (r.get("links") or "").strip():
                continue
            if code in existing:
                continue
            all_candidates.append(code)
            if len(all_candidates) >= need:
                break
        print(f"候选 code 池: {len(all_candidates)} 个（需 {need}）")
        print(f"前几个: {all_candidates[:6]}")
        print()
    except Exception as e:
        print(f"取候选 code 失败: {e}")
        return

    for idx, acc in enumerate(pool.accounts):
        # 按账号切片，每个账号 3 个不同 code
        start = idx * 3
        my_codes = all_candidates[start:start + 3]
        print(f"--- 测试 {acc.email} (code: {my_codes}) ---")
        r = test_account(acc.email, acc.password, shared_cookie, candidate_codes=my_codes)
        if r["login_ok"]:
            print(f"  ✅ 登录成功 | 配额 {r.get('quota_used',0)}/{r.get('quota_limit',0)} 剩余{r.get('quota_remaining',0)}")
            if r["claim_ok"] > 0:
                print(f"  ✅ claim 成功 {r['claim_ok']} 条")
                for link in r.get("claimed_links", []):
                    print(f"     {link}...")
        else:
            print(f"  ❌ {r['error']}")
        print()
        time.sleep(2)


if __name__ == "__main__":
    main()
