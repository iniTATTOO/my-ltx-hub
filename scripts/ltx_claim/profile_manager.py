"""多 Profile 浏览器管理器

为每个账号创建独立的 user_data_dir，实现会话隔离。
每个账号登录一次后，会话永久保存在独立 profile 中。

用法：
  python scripts/ltx_claim/profile_manager.py list          # 列出所有账号和登录状态
  python scripts/ltx_claim/profile_manager.py login <email> # 启动独立浏览器窗口登录
  python scripts/ltx_claim/profile_manager.py extract <email> # 从 profile 提取 cookie
  python scripts/ltx_claim/profile_manager.py extract-all    # 批量提取所有已登录账号
"""
import sys
import json
import base64
import ctypes
import sqlite3
import shutil
import subprocess
import tempfile
import time
import hashlib
from ctypes import wintypes
from pathlib import Path

PROJECT = Path(r'E:\git\my-ltx-hub')
ACCOUNTS = PROJECT / 'accounts.json'
PROFILES_DIR = PROJECT / 'ltx_profiles'
BROWSER_EXE = r'E:\Program Files\115Chrome\Application\115chrome.exe'
TARGET_URL = 'https://ltxlib.dpdns.org'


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


def get_master_key(local_state_path: Path) -> bytes:
    ls = json.loads(local_state_path.read_text(encoding='utf-8'))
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


# ===== Profile 路径 =====
def profile_dir(email: str) -> Path:
    safe = email.replace('@', '_at_').replace('.', '_')
    return PROFILES_DIR / safe


def cookies_db_path(email: str) -> Path:
    return profile_dir(email) / 'Default' / 'Network' / 'Cookies'


def local_state_path(email: str) -> Path:
    return profile_dir(email) / 'Local State'


# ===== 命令 =====
def cmd_list():
    acc = json.loads(ACCOUNTS.read_text(encoding='utf-8'))
    print(f'账号总数: {len(acc["accounts"])}\n')
    print(f'{"邮箱":35s} {"Profile":8s} {"Cookies":8s} {"状态"}')
    print('-' * 70)
    for a in acc['accounts']:
        email = a['email']
        pd = profile_dir(email)
        has_profile = pd.exists()
        has_cookies = cookies_db_path(email).exists()
        status = ''
        if has_profile and has_cookies:
            status = '✓ 已创建'
        elif has_profile:
            status = '○ 需登录'
        else:
            status = '✗ 未初始化'
        print(f'{email:35s} {"✓" if has_profile else "✗":8s} {"✓" if has_cookies else "✗":8s} {status}')


def cmd_login(email: str):
    pd = profile_dir(email)
    pd.mkdir(parents=True, exist_ok=True)

    # 先杀掉所有 115Chrome 进程，防止新进程被合并到现有窗口
    print('关闭所有 115Chrome 进程...')
    subprocess.run(['taskkill', '/f', '/im', '115chrome.exe'],
                   capture_output=True)
    time.sleep(2)

    print(f'启动独立浏览器窗口: {email}')
    print(f'Profile 目录: {pd}')
    print(f'请在打开的窗口中登录 ltxlib.dpdns.org')
    print(f'登录完成后关闭窗口，然后运行 extract 命令\n')

    cmd = [
        BROWSER_EXE,
        f'--user-data-dir={pd}',
        f'--no-first-run',
        f'--no-default-browser-check',
        f'--new-window',
        TARGET_URL,
    ]
    subprocess.Popen(cmd)


def cmd_extract(email: str):
    """从指定 profile 提取 cookie"""
    db = cookies_db_path(email)
    ls = local_state_path(email)
    if not db.exists():
        print(f'✗ Profile 中没有 Cookies 数据库: {db}')
        return None

    tmp_db = Path(tempfile.gettempdir()) / f'ltx_profile_{hashlib.md5(email.encode()).hexdigest()[:8]}.db'
    try:
        shutil.copy2(db, tmp_db)
    except (PermissionError, OSError):
        if tmp_db.exists():
            tmp_db.unlink()
        subprocess.run(['esentutl', '/y', str(db), '/d', str(tmp_db), '/vss'],
                       capture_output=True, timeout=30)

    master_key = get_master_key(ls)
    conn = sqlite3.connect(str(tmp_db))
    cur = conn.cursor()
    cur.execute("SELECT name, encrypted_value FROM cookies WHERE host_key LIKE '%dpdns%'")
    rows = cur.fetchall()
    conn.close()
    if tmp_db.exists():
        tmp_db.unlink()

    cookies = {}
    for name, enc_val in rows:
        try:
            cookies[name] = aes_gcm_decrypt(master_key, enc_val)
        except Exception:
            pass

    if not cookies:
        print(f'✗ {email}: 未找到 dpdns cookie（可能未登录）')
        return None

    print(f'✓ {email}: 提取到 {len(cookies)} 个 cookie')
    for k in ['cf_clearance', 'ltx_c', 'ltx_crypto', 'ltx_pass', 'ltx_u']:
        v = cookies.get(k, '')
        print(f'  {k:15s}: {"有 (" + str(len(v)) + ")" if v else "缺失"}')
    return cookies


def cmd_extract_all():
    """批量提取所有已登录账号的 cookie，更新 accounts.json"""
    acc = json.loads(ACCOUNTS.read_text(encoding='utf-8'))
    updated = 0
    skipped = 0
    shared_cf = None

    for a in acc['accounts']:
        email = a['email']
        cookies = cmd_extract(email)
        if not cookies:
            skipped += 1
            continue

        # 更新账号独立 cookie
        ac = '; '.join(f'{k}={cookies[k]}' for k in ['ltx_pass', 'ltx_u'] if cookies.get(k))
        if ac:
            a['cookie'] = ac
            updated += 1

        # 共享 cf_clearance 取第一个有效的
        if shared_cf is None:
            shared_cf = '; '.join(f'{k}={cookies[k]}' for k in ['cf_clearance', 'ltx_c', 'ltx_crypto'] if cookies.get(k))

        time.sleep(0.5)  # 避免太快

    if shared_cf:
        acc['verified_cookie'] = shared_cf
        print(f'\n共享 verified_cookie 已更新 ({len(shared_cf)} 字符)')

    ACCOUNTS.write_text(json.dumps(acc, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'\n完成: 更新 {updated} 个账号, 跳过 {skipped} 个')


# ===== 入口 =====
if __name__ == '__main__':
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(0)

    cmd = sys.argv[1]
    if cmd == 'list':
        cmd_list()
    elif cmd == 'login' and len(sys.argv) >= 3:
        cmd_login(sys.argv[2])
    elif cmd == 'extract' and len(sys.argv) >= 3:
        cmd_extract(sys.argv[2])
    elif cmd == 'extract-all':
        cmd_extract_all()
    else:
        print(__doc__)
