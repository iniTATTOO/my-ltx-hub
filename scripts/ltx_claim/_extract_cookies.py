"""从 115Chrome 读取 ltxlib.dpdns.org 的 cookie，直接更新 accounts.json 的 verified_cookie。

不在对话里输出 cookie 明文，只更新本地文件。
"""
import sqlite3, shutil, os, tempfile, json, base64
import ctypes
from ctypes import wintypes
from pathlib import Path

# ===== DPAPI =====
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
    # 去掉 DPAPI 前缀（5 字节）
    if enc_key[:5] == b'DPAPI':
        enc_key = enc_key[5:]
    return dpapi_decrypt(enc_key)

def aes_gcm_decrypt(key: bytes, enc_val: bytes) -> str:
    """Chrome v10 格式：'v10' + 12字节 nonce + 密文 + 16字节 tag"""
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    prefix = enc_val[:3]
    if prefix not in (b'v10', b'v11'):
        # 旧格式直接 DPAPI
        return dpapi_decrypt(enc_val).decode('utf-8', 'replace')
    nonce = enc_val[3:15]
    ciphertext_tag = enc_val[15:]
    aes = AESGCM(key)
    plain = aes.decrypt(nonce, ciphertext_tag, None)
    return plain.decode('utf-8', 'replace')

def main():
    master_key = get_master_key()
    print(f'master key 长度: {len(master_key)}')

    # 复制 cookie 数据库
    src = Path(r'C:\Users\Administrator\AppData\Local\115Chrome\User Data\Default\Network\Cookies')
    tmp = Path(tempfile.gettempdir()) / '115_cookies_copy.db'
    shutil.copy2(src, tmp)

    conn = sqlite3.connect(str(tmp))
    cur = conn.cursor()
    cur.execute('SELECT name, encrypted_value FROM cookies WHERE host_key LIKE "%dpdns%"')
    rows = cur.fetchall()
    conn.close()
    os.unlink(tmp)

    cookies = {}
    for name, enc_val in rows:
        try:
            cookies[name] = aes_gcm_decrypt(master_key, enc_val)
        except Exception as e:
            print(f'{name}: 解密失败 {e}')

    print(f'解密成功: {list(cookies.keys())}')
    for k, v in cookies.items():
        print(f'  {k}: 长度 {len(v)}')

    # 拼接
    cookie_str = '; '.join(f'{k}={v}' for k, v in cookies.items())
    print(f'\n拼接后 cookie 长度: {len(cookie_str)}')
    print(f'含 ltx_verified: {"ltx_verified" in cookies}')

    # 更新 accounts.json
    accounts_path = Path('accounts.json')
    data = json.loads(accounts_path.read_text(encoding='utf-8'))
    old_len = len(data.get('verified_cookie', ''))
    data['verified_cookie'] = cookie_str
    accounts_path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'\n已更新 accounts.json: verified_cookie 长度 {old_len} → {len(cookie_str)}')

if __name__ == '__main__':
    main()
