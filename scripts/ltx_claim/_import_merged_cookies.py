"""解析 merged_ltx_cookies.txt，把每个账号的 cookie 写入 accounts.json

合并文件格式（每个账号一个块）:
  email: xxx@xx.com
  exported_at: ...
  quota_used: ...
  ...
  cf_clearance: ...
  ltx_c: ...
  ltx_crypto: ...
  ltx_pass: ...
  ltx_u: ...
"""
import json
import re
from pathlib import Path

PROJECT = Path(r'E:\git\my-ltx-hub')
MERGED = PROJECT / 'ltx_claim_local' / 'merged_ltx_cookies.txt'
ACCOUNTS = PROJECT / 'accounts.json'

FIELDS = ['cf_clearance', 'ltx_c', 'ltx_crypto', 'ltx_pass', 'ltx_u']


def parse_blocks(text: str) -> list[dict]:
    """把合并文本按账号块解析成 dict 列表"""
    blocks = []
    cur = {}
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        m = re.match(r'^([a-z_]+)\s*:\s*(.*)$', line, re.IGNORECASE)
        if not m:
            continue
        key, val = m.group(1).strip(), m.group(2).strip()
        if key == 'email':
            if cur:
                blocks.append(cur)
            cur = {'email': val}
        else:
            cur[key] = val
    if cur:
        blocks.append(cur)
    return blocks


def main():
    text = MERGED.read_text(encoding='utf-8')
    blocks = parse_blocks(text)
    print(f'解析到 {len(blocks)} 个账号块')

    acc = json.loads(ACCOUNTS.read_text(encoding='utf-8'))
    by_email = {a['email']: a for a in acc['accounts']}

    updated = 0
    skipped = 0
    shared_fallback = None  # 用第一个块的共享字段作为 verified_cookie 兜底

    for b in blocks:
        email = b.get('email')
        if not email:
            continue
        # 账号独立 cookie：ltx_pass + ltx_u
        account_cookie = '; '.join(
            f'{f}={b[f]}' for f in ['ltx_pass', 'ltx_u'] if b.get(f)
        )
        if not account_cookie:
            print(f'  ✗ {email}: 缺少 ltx_pass/ltx_u，跳过')
            skipped += 1
            continue

        if email in by_email:
            by_email[email]['cookie'] = account_cookie
            updated += 1
            print(f'  ✓ {email}: cookie 已写入 (ltx_pass 长度 {len(b.get("ltx_pass",""))})')
        else:
            print(f'  ⚠ {email}: 不在 accounts.json 中，跳过')
            skipped += 1

        # 共享 cookie（cf_clearance + ltx_c + ltx_crypto）取第一个有效块
        if shared_fallback is None:
            shared = '; '.join(f'{f}={b[f]}' for f in ['cf_clearance', 'ltx_c', 'ltx_crypto'] if b.get(f))
            if shared:
                shared_fallback = shared

    # 更新共享 verified_cookie（如果当前为空或被覆盖）
    if shared_fallback:
        old = acc.get('verified_cookie', '')
        acc['verified_cookie'] = shared_fallback
        print(f'\n共享 verified_cookie 已更新（{len(shared_fallback)} 字符）')
        print(f'  旧值长度: {len(old)}')

    ACCOUNTS.write_text(json.dumps(acc, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'\n完成: 更新 {updated} 个账号, 跳过 {skipped} 个')


if __name__ == '__main__':
    main()
