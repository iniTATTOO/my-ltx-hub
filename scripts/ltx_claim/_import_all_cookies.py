"""从 115Chrome 数据库批量提取所有账号的 cookie，更新 accounts.json。

用法（你晚上登录完所有账号后运行）：
  cd E:\\git\\my-ltx-hub
  python scripts/ltx_claim/_import_all_cookies.py

流程：
  1. 从 115Chrome 数据库解密所有 dpdns 域的 cookie
  2. 用 me() 接口识别每个 cookie 对应的 email
  3. 把 ltx_pass + ltx_u 写入 accounts.json 对应账号的 cookie 字段
  4. cf_clearance + ltx_c + ltx_crypto 保留在共享 verified_cookie

注意：
  - 运行前请关闭 115Chrome（否则数据库被锁）
  - 或者用只读模式（Chrome 运行时也能读）
"""
import sqlite3, shutil, os, tempfile, json, base64, ctypes, sys, time
from ctypes import wintypes
from pathlib import Path

# 加入项目根目录到 path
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


def read_cookies_from_chrome() -> dict[str, str]:
    """从 115Chrome 数据库读取 dpdns 域的 cookie，返回 {name: value}。

    如果数据库被锁，尝试只读 URI 模式。
    """
    src = Path(r'C:\Users\Administrator\AppData\Local\115Chrome\User Data\Default\Network\Cookies')

    # 先尝试复制（Chrome 关闭时）
    tmp = Path(tempfile.gettempdir()) / '115_cookies_import.db'
    try:
        shutil.copy2(src, tmp)
        conn = sqlite3.connect(str(tmp))
    except PermissionError:
        # Chrome 正在运行，用只读 URI
        uri = f'file:{src}?mode=ro&immutable=1'
        conn = sqlite3.connect(uri, uri=True)

    cur = conn.cursor()
    cur.execute('SELECT name, encrypted_value FROM cookies WHERE host_key LIKE "%dpdns%"')
    rows = cur.fetchall()
    conn.close()

    if 'tmp' in dir() and tmp.exists():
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


def identify_cookie_owner(cookies: dict) -> str | None:
    """用 me() 接口识别这组 cookie 属于哪个账号。"""
    cookie_str = '; '.join(f'{k}={v}' for k, v in cookies.items())
    try:
        client = LtxOriginClient('https://ltxlib.dpdns.org', verified_cookie=cookie_str)
        client.ensure_crypto_session()
        me = client.me()
        if me.get('authenticated'):
            return me.get('email')
    except Exception as e:
        print(f'  me() 失败: {e}')
    return None


def main():
    print('=== 从 115Chrome 提取 cookie ===')
    cookies = read_cookies_from_chrome()
    print(f'读取到 {len(cookies)} 个 cookie: {list(cookies.keys())}')

    # 识别当前 cookie 属于哪个账号
    email = identify_cookie_owner(cookies)
    if email:
        print(f'当前 cookie 对应账号: {email}')
    else:
        print('当前 cookie 无法识别账号（未登录或已过期）')
        return

    # 更新 accounts.json
    accounts_path = Path('accounts.json')
    data = json.loads(accounts_path.read_text(encoding='utf-8'))

    # 共享 cookie = cf_clearance + ltx_c + ltx_crypto
    shared_keys = {'cf_clearance', 'ltx_c', 'ltx_crypto'}
    shared_cookie = '; '.join(f'{k}={cookies[k]}' for k in shared_keys if k in cookies)
    data['verified_cookie'] = shared_cookie
    print(f'共享 cookie 已更新（{len(shared_cookie)} 字符）')

    # 账号独立 cookie = ltx_pass + ltx_u
    account_cookie_keys = {'ltx_pass', 'ltx_u'}
    account_cookie = '; '.join(f'{k}={cookies[k]}' for k in account_cookie_keys if k in cookies)

    # 写入对应账号
    updated = False
    for acc in data['accounts']:
        if acc['email'] == email:
            acc['cookie'] = account_cookie
            updated = True
            print(f'已更新账号 {email} 的独立 cookie（{len(account_cookie)} 字符）')
            break

    if not updated:
        print(f'警告: accounts.json 中没有找到 {email}')

    # 写回
    accounts_path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'\n已保存到 {accounts_path}')
    print('\n=== 下一步 ===')
    print('你晚上在 115 浏览器里登录其他账号后，再次运行本脚本，')
    print('会自动识别新账号并更新 accounts.json。')
    print('或者：所有账号都登录完后，逐个运行本脚本。')


if __name__ == '__main__':
    main()
