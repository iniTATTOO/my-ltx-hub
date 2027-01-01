"""批量自动密码登录所有账号，提取 cookie 更新 accounts.json

用户已明确授权自动密码登录。
每个账号：用共享 cf_clearance + 密码登录 -> 从 cookiejar 提取 ltx_pass/ltx_u -> 写入 accounts.json
"""
import json, sys, time, http.cookiejar
sys.path.insert(0, r'E:\git\my-ltx-hub')
from scripts.ltx_claim.transport import LtxOriginClient

ACCOUNTS_PATH = r'E:\git\my-ltx-hub\accounts.json'

acc = json.load(open(ACCOUNTS_PATH, encoding='utf-8'))
shared = acc['verified_cookie']

logged_in = []
failed = []
already_ok = []

for i, a in enumerate(acc['accounts']):
    email = a['email']
    password = a['password']

    # 跳过已知有效的
    if email == 'zhuque010712@gmail.com' and a.get('cookie'):
        already_ok.append(email)
        print(f'[{i+1:2d}/{len(acc["accounts"])}] {email}: 已有有效 cookie，跳过')
        continue

    try:
        c = LtxOriginClient('https://ltxlib.dpdns.org', verified_cookie=shared)
        c.ensure_crypto_session()

        # 纯密码登录
        result = c.login(email, password)

        # 从 cookiejar 提取 ltx_pass + ltx_u
        cookies = {}
        for ck in c.cookiejar:
            if 'dpdns' in ck.domain and ck.name in ('ltx_pass', 'ltx_u'):
                cookies[ck.name] = ck.value

        if cookies.get('ltx_pass') and cookies.get('ltx_u'):
            a['cookie'] = f"ltx_pass={cookies['ltx_pass']}; ltx_u={cookies['ltx_u']}"
            logged_in.append(email)
            print(f'[{i+1:2d}/{len(acc["accounts"])}] {email}: ✓ 登录成功，cookie 已保存')
        else:
            failed.append((email, f'登录返回但无 cookie: {result}'))
            print(f'[{i+1:2d}/{len(acc["accounts"])}] {email}: ⚠ 返回成功但 cookiejar 无 ltx_pass/ltx_u')

    except Exception as e:
        err = str(e)[:80]
        failed.append((email, err))
        print(f'[{i+1:2d}/{len(acc["accounts"])}] {email}: ✗ {err}')

    # 每 10 个账号暂停 5 秒
    if (i + 1) % 10 == 0:
        print(f'  --- 暂停 5 秒避免限流 ---')
        time.sleep(5)
    else:
        time.sleep(2)

# 保存
json.dump(acc, open(ACCOUNTS_PATH, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)

print(f'\n{"="*50}')
print(f'已有有效: {len(already_ok)}')
print(f'新登录成功: {len(logged_in)}')
print(f'登录失败: {len(failed)}')
if failed:
    print(f'\n失败清单:')
    for email, reason in failed:
        print(f'  {email}: {reason}')
