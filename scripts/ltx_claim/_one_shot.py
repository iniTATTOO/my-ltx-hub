"""一键完成：提取新鲜cookie -> 更新accounts -> 批量密码登录 -> 跑claim"""
import sqlite3, shutil, tempfile, base64, ctypes, json, time, subprocess, sys
from ctypes import wintypes
from pathlib import Path
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

PROJECT = Path(r'E:\git\my-ltx-hub')
ACCOUNTS = PROJECT / 'accounts.json'

# === DPAPI ===
class DATA_BLOB(ctypes.Structure):
    _fields_ = [('cbData', wintypes.DWORD), ('pbData', ctypes.POINTER(ctypes.c_char))]

def dpapi_decrypt(data):
    bi = DATA_BLOB(len(data), ctypes.cast(ctypes.c_char_p(data), ctypes.POINTER(ctypes.c_char)))
    bo = DATA_BLOB()
    if not ctypes.windll.crypt32.CryptUnprotectData(ctypes.byref(bi), None, None, None, None, 0, ctypes.byref(bo)):
        raise OSError(ctypes.GetLastError())
    size = bo.cbData
    buf = ctypes.create_string_buffer(size)
    ctypes.memmove(buf, bo.pbData, size)
    ctypes.windll.kernel32.LocalFree(bo.pbData)
    return buf.raw

# === 提取 cookie ===
user_data = Path(r'C:\Users\Administrator\AppData\Local\115Chrome\User Data')
ls = json.loads((user_data / 'Local State').read_text(encoding='utf-8'))
enc_key = base64.b64decode(ls['os_crypt']['encrypted_key'])
key = dpapi_decrypt(enc_key[5:])

src = user_data / 'Default' / 'Network' / 'Cookies'
tmp = Path(tempfile.gettempdir()) / 'cookies_fresh.db'
# 用 esentutl 复制锁定文件
subprocess.run(['esentutl', '/y', str(src), '/d', str(tmp), '/vss'], capture_output=True, timeout=30)
if not tmp.exists():
    shutil.copy2(src, tmp)

conn = sqlite3.connect(str(tmp))
cur = conn.cursor()
cur.execute("SELECT name, encrypted_value FROM cookies WHERE host_key LIKE '%dpdns%'")
rows = cur.fetchall()
conn.close()
tmp.unlink()

cookies = {}
for name, enc in rows:
    try:
        if enc[:3] in (b'v10', b'v11'):
            cookies[name] = AESGCM(key).decrypt(enc[3:15], enc[15:], None).decode()
        else:
            cookies[name] = dpapi_decrypt(enc).decode()
    except: pass

print(f'[{time.strftime("%H:%M:%S")}] 提取到 {len(cookies)} 个 cookie')
for k in ['cf_clearance','ltx_c','ltx_crypto','ltx_pass','ltx_u']:
    v = cookies.get(k,'')
    print(f'  {k}: {"有("+str(len(v))+")" if v else "缺失"}')

# === 更新 accounts.json ===
acc = json.loads(ACCOUNTS.read_text(encoding='utf-8'))
shared = '; '.join(f'{k}={cookies[k]}' for k in ['cf_clearance','ltx_c','ltx_crypto'] if cookies.get(k))
acc['verified_cookie'] = shared
ACCOUNTS.write_text(json.dumps(acc, ensure_ascii=False, indent=2), encoding='utf-8')
print(f'[{time.strftime("%H:%M:%S")}] verified_cookie 已更新 ({len(shared)} 字符)')

# === 批量密码登录 ===
sys.path.insert(0, str(PROJECT))
from scripts.ltx_claim.transport import LtxOriginClient

logged_in = 0
failed = 0
for i, a in enumerate(acc['accounts']):
    email = a['email']
    if email == 'zhuque010712@gmail.com' and a.get('cookie'):
        continue
    try:
        c = LtxOriginClient('https://ltxlib.dpdns.org', verified_cookie=shared)
        c.ensure_crypto_session()
        result = c.login(email, a['password'])
        ck = {}
        for cj in c.cookiejar:
            if 'dpdns' in cj.domain and cj.name in ('ltx_pass', 'ltx_u'):
                ck[cj.name] = cj.value
        if ck.get('ltx_pass') and ck.get('ltx_u'):
            a['cookie'] = f"ltx_pass={ck['ltx_pass']}; ltx_u={ck['ltx_u']}"
            logged_in += 1
            print(f'  [{i+1}] {email}: ✓')
        else:
            failed += 1
            print(f'  [{i+1}] {email}: ⚠ 无cookie')
    except Exception as e:
        failed += 1
        print(f'  [{i+1}] {email}: ✗ {str(e)[:50]}')
    if (i+1) % 5 == 0:
        time.sleep(3)
    else:
        time.sleep(1)

ACCOUNTS.write_text(json.dumps(acc, ensure_ascii=False, indent=2), encoding='utf-8')
print(f'[{time.strftime("%H:%M:%S")}] 登录完成: 成功{logged_in} 失败{failed}')

# === 立即跑 claim ===
print(f'[{time.strftime("%H:%M:%S")}] 开始跑 claim...')
subprocess.run([sys.executable, '-m', 'scripts.ltx_claim.cli', '--accounts', str(ACCOUNTS)],
               cwd=str(PROJECT))
