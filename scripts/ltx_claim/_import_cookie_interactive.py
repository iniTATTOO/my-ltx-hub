"""交互式 cookie 导入脚本：每登录一个账号运行一次。

流程：
  1. 从 115Chrome 数据库提取当前 cookie
  2. 用 me() 接口识别账号 email
  3. 显示 cookie 摘要（不显示明文，只显示长度和指纹）
  4. 等你确认后写入 accounts.json

用法（在 E:\\git\\my-ltx-hub 目录下运行）：
  python scripts/ltx_claim/_import_cookie_interactive.py

注意：
  - 运行前请在 115 浏览器里登录你要导入的账号
  - 如果 115Chrome 正在运行，脚本会用只读模式读取数据库
"""
import sqlite3, shutil, os, tempfile, json, base64, ctypes, sys, hashlib
from ctypes import wintypes
from pathlib import Path

# 加入项目根目录
sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from scripts.ltx_claim.transport import LtxOriginClient

# ===== DPAPI 解密 =====
class DATA_BLOB(ctypes.Structure):
    _fields_ = [('cbData', wintypes.DWORD), ('pbData', ctypes.POINTER(ctypes.c_char))]

def dpapi_decrypt(data: bytes) -> bytes:
    blob_in = DATA_BLOB(len(data), ctypes.cast(ctypes.c_char_p(data), ctypes.POINTER(ctypes.c_char)))
    blob_out = DATA_BLOB()
    if not ctypes.windll.crypt32.CryptUnprotectData(
        ctypes.byref(blob_in), None, None, None, None, 0, ctypes.byref(blob_out)
    ):
        raise OSError(f'DPAPI 失败: {ctypes.GetLastError()}')
    size = blob_out.cbData
    buf = ctypes.create_string_buffer(size)
    ctypes.memmove(buf, blob_out.pbData, size)
    ctypes.windll.kernel32.LocalFree(blob_out.pbData)
    return buf.raw

def get_master_key() -> bytes:
    ls_path = Path(r'C:\Users\Administrator\AppData\Local\115Chrome\User Data\Local State')
    ls = json.loads(ls_path.read_text(encoding='utf-8'))
    enc_key = base64.b64decode(ls['os_crypt']['encrypted_key'])
    if enc_key[:5] == b'DPAPI':
        enc_key = enc_key[5:]
    return dpapi_decrypt(enc_key)

def aes_gcm_decrypt(key: bytes, enc_val: bytes) -> str:
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    if enc_val[:3] not in (b'v10', b'v11'):
        return dpapi_decrypt(enc_val).decode('utf-8', 'replace')
    nonce = enc_val[3:15]
    ct = enc_val[15:]
    return AESGCM(key).decrypt(nonce, ct, None).decode('utf-8', 'replace')


def read_cookies() -> dict:
    """从 115Chrome 数据库读取 dpdns cookie。"""
    src = Path(r'C:\Users\Administrator\AppData\Local\115Chrome\User Data\Default\Network\Cookies')
    tmp = Path(tempfile.gettempdir()) / '115_cookies_interactive.db'

    try:
        shutil.copy2(src, tmp)
        conn = sqlite3.connect(str(tmp))
    except PermissionError:
        uri = f'file:{src}?mode=ro&immutable=1'
        conn = sqlite3.connect(uri, uri=True)

    cur = conn.cursor()
    cur.execute('SELECT name, encrypted_value FROM cookies WHERE host_key LIKE "%dpdns%"')
    rows = cur.fetchall()
    conn.close()

    if tmp.exists():
        try:
            os.unlink(tmp)
        except:
            pass

    master_key = get_master_key()
    cookies = {}
    for name, enc_val in rows:
        try:
            cookies[name] = aes_gcm_decrypt(master_key, enc_val)
        except Exception as e:
            print(f'  {name}: 解密失败 {e}')
    return cookies


def identify_owner(cookies: dict) -> tuple[str | None, dict | None]:
    """识别 cookie 属于哪个账号，返回 (email, me_response)。"""
    cookie_str = '; '.join(f'{k}={v}' for k, v in cookies.items())
    try:
        client = LtxOriginClient('https://ltxlib.dpdns.org', verified_cookie=cookie_str)
        client.ensure_crypto_session()
        me = client.me()
        if me.get('authenticated'):
            return me.get('email'), me
    except Exception as e:
        print(f'  me() 调用失败: {e}')
    return None, None


def fingerprint(s: str) -> str:
    """生成指纹（前 8 位 hash），用于确认信息是否变化。"""
    return hashlib.sha256(s.encode()).hexdigest()[:8]


def main():
    print('=' * 60)
    print('LTX Cookie 导入工具')
    print('=' * 60)
    print()

    # 1. 读取 cookie
    print('[1] 从 115Chrome 数据库读取 cookie...')
    cookies = read_cookies()
    if not cookies:
        print('❌ 未读取到任何 dpdns cookie，请确认你已在 115 浏览器登录 ltxlib.dpdns.org')
        return
    print(f'    读取到 {len(cookies)} 个 cookie: {list(cookies.keys())}')
    print()

    # 2. 识别账号
    print('[2] 识别当前登录账号...')
    email, me = identify_owner(cookies)
    if not email:
        print('❌ 当前 cookie 未登录或已过期，请在 115 浏览器重新登录')
        return
    print(f'    当前账号: {email}')
    q = me.get('resourceQuota', {})
    print(f'    当前配额: {q.get("used")}/{q.get("limit")} (剩余 {q.get("remaining")})')
    print()

    # 3. 显示 cookie 摘要（不显示明文）
    print('[3] Cookie 摘要（指纹，不显示明文）:')
    for name in ['cf_clearance', 'ltx_c', 'ltx_crypto', 'ltx_pass', 'ltx_u']:
        if name in cookies:
            val = cookies[name]
            fp = fingerprint(val)
            print(f'    {name:15s}: 长度 {len(val):4d}, 指纹 {fp}')
        else:
            print(f'    {name:15s}: 缺失')
    print()

    # 4. 检查 accounts.json 状态
    accounts_path = Path('accounts.json')
    data = json.loads(accounts_path.read_text(encoding='utf-8'))

    # 找对应账号
    target = None
    for acc in data['accounts']:
        if acc['email'] == email:
            target = acc
            break

    if not target:
        print(f'⚠️  accounts.json 中没有找到 {email}')
        print('    是否要添加为新账号？(需要你手动提供 password)')
        ans = input('    输入 y 添加，其他跳过: ').strip().lower()
        if ans == 'y':
            pw = input('    输入该账号的密码: ').strip()
            target = {'email': email, 'password': pw}
            data['accounts'].append(target)
        else:
            print('已取消')
            return

    old_cookie = target.get('cookie', '')
    if old_cookie:
        print(f'[4] 该账号已有 cookie（指纹 {fingerprint(old_cookie)}）')
        print('    本次导入将覆盖旧 cookie')
    else:
        print(f'[4] 该账号当前无独立 cookie，将新增')
    print()

    # 5. 确认写入
    print('[5] 确认写入:')
    print(f'    账号: {email}')
    print(f'    将写入的 cookie 字段: ltx_pass + ltx_u（指纹 {fingerprint(cookies.get("ltx_pass",""))}_{fingerprint(cookies.get("ltx_u",""))}）')
    print(f'    共享 cookie（cf_clearance + ltx_c + ltx_crypto）将更新到 verified_cookie')
    print()
    ans = input('    输入 y 确认写入，其他取消: ').strip().lower()
    if ans != 'y':
        print('已取消，未写入任何更改')
        return

    # 6. 写入
    print()
    print('[6] 写入 accounts.json...')

    # 共享 cookie
    shared_keys = ['cf_clearance', 'ltx_c', 'ltx_crypto']
    shared_cookie = '; '.join(f'{k}={cookies[k]}' for k in shared_keys if k in cookies)
    old_shared_len = len(data.get('verified_cookie', ''))
    data['verified_cookie'] = shared_cookie
    print(f'    verified_cookie: {old_shared_len} → {len(shared_cookie)} 字符')

    # 账号独立 cookie
    account_keys = ['ltx_pass', 'ltx_u']
    account_cookie = '; '.join(f'{k}={cookies[k]}' for k in account_keys if k in cookies)
    target['cookie'] = account_cookie
    print(f'    {email} 独立 cookie: {len(account_cookie)} 字符')

    # 写回
    accounts_path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'    已保存到 {accounts_path}')
    print()
    print('✅ 导入完成！')
    print()
    print('=== 下一步 ===')
    print('1. 在 115 浏览器退出当前账号')
    print('2. 登录下一个账号')
    print('3. 再次运行本脚本')


if __name__ == '__main__':
    main()
