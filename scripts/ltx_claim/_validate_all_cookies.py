"""批量验证所有账号 cookie 的有效性，输出有效/无效清单"""
import json, sys, time
sys.path.insert(0, r'E:\git\my-ltx-hub')
from scripts.ltx_claim.transport import LtxOriginClient

acc = json.load(open(r'E:\git\my-ltx-hub\accounts.json', encoding='utf-8'))
shared = acc['verified_cookie']

valid = []
invalid = []
no_cookie = []

for i, a in enumerate(acc['accounts']):
    email = a['email']
    cookie_str = a.get('cookie', '')
    if not cookie_str:
        no_cookie.append(email)
        print(f'[{i+1:2d}/{len(acc["accounts"])}] {email}: 无 cookie')
        continue

    full_cookie = shared + '; ' + cookie_str
    try:
        c = LtxOriginClient('https://ltxlib.dpdns.org', verified_cookie=full_cookie)
        c.ensure_crypto_session()
        me = c.me()
        if me.get('authenticated'):
            q = me.get('resourceQuota', {})
            rem = q.get('remaining', '?')
            valid.append((email, rem))
            print(f'[{i+1:2d}/{len(acc["accounts"])}] {email}: ✓ 有效 (剩余 {rem})')
        else:
            invalid.append(email)
            print(f'[{i+1:2d}/{len(acc["accounts"])}] {email}: ✗ 未认证')
    except Exception as e:
        err = str(e)[:60]
        invalid.append(email)
        print(f'[{i+1:2d}/{len(acc["accounts"])}] {email}: ✗ {err}')

    time.sleep(1)  # 避免限流

print(f'\n{"="*50}')
print(f'有效账号: {len(valid)}')
print(f'无效账号: {len(invalid)}')
print(f'无 cookie: {len(no_cookie)}')

# 保存结果
result = {'valid': valid, 'invalid': invalid, 'no_cookie': no_cookie}
with open(r'E:\git\my-ltx-hub\ltx_claim_local\cookie_validation.json', 'w', encoding='utf-8') as f:
    json.dump(result, f, ensure_ascii=False, indent=2)
print(f'\n结果已保存到 ltx_claim_local/cookie_validation.json')
