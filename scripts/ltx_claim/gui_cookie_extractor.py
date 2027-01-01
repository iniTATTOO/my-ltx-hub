"""LTX Cookie 提取工具（Tkinter GUI 版）

用法：
  1. 在 115 浏览器登录你要提取的账号
  2. 运行本脚本：python scripts/ltx_claim/gui_cookie_extractor.py
  3. 点"读取当前 Cookie"按钮
  4. 确认 GUI 显示的 cookie 信息无误
  5. 点"确认并导出 TXT"按钮
  6. 在 ltx_claim_local/cookies_txt/ 目录会生成一个 txt 文件
  7. 登录下一个账号，重复 1-6
  8. 全部导完后，把所有 txt 文件合并发给助手

注意：
  - 如果读取失败，先完全关闭 115Chrome（包括右下角托盘图标），再重试
  - 每个账号导出一个独立的 txt 文件
"""
import sys
import os
import json
import base64
import ctypes
import sqlite3
import shutil
import tempfile
import subprocess
import time
import hashlib
import threading
from ctypes import wintypes
from pathlib import Path

# 加入项目根目录
PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

# ===== DPAPI 解密 =====
class DATA_BLOB(ctypes.Structure):
    _fields_ = [('cbData', wintypes.DWORD), ('pbData', ctypes.POINTER(ctypes.c_char))]


def dpapi_decrypt(data: bytes) -> bytes:
    blob_in = DATA_BLOB(len(data), ctypes.cast(ctypes.c_char_p(data), ctypes.POINTER(ctypes.c_char)))
    blob_out = DATA_BLOB()
    if not ctypes.windll.crypt32.CryptUnprotectData(
        ctypes.byref(blob_in), None, None, None, None, 0, ctypes.byref(blob_out)
    ):
        raise OSError(f'DPAPI 解密失败: {ctypes.GetLastError()}')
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


# ===== 读取浏览器 cookie（带多重回退） =====
COOKIE_DB_PATH = Path(r'C:\Users\Administrator\AppData\Local\115Chrome\User Data\Default\Network\Cookies')


def read_cookies_from_chrome() -> tuple[dict, str]:
    """读取 115Chrome 的 dpdns cookie。返回 (cookies_dict, 错误信息)。"""
    tmp_db = Path(tempfile.gettempdir()) / 'ltx_cookies_extract.db'

    # 方法 1: 直接复制（Chrome 关闭时）
    try:
        shutil.copy2(COOKIE_DB_PATH, tmp_db)
        conn = sqlite3.connect(str(tmp_db))
        method = '直接复制'
    except (PermissionError, OSError):
        # 方法 2: esentutl /vss（需要管理员）
        try:
            if tmp_db.exists():
                os.unlink(tmp_db)
            result = subprocess.run(
                ['esentutl', '/y', str(COOKIE_DB_PATH), '/d', str(tmp_db), '/vss'],
                capture_output=True, text=True, timeout=30
            )
            if tmp_db.exists() and tmp_db.stat().st_size > 0:
                conn = sqlite3.connect(str(tmp_db))
                method = 'esentutl 卷影副本'
            else:
                # 方法 3: 只读 URI
                uri_path = COOKIE_DB_PATH.as_posix()
                uri = f'file:///{uri_path}?mode=ro&immutable=1'
                conn = sqlite3.connect(uri, uri=True)
                method = '只读 URI'
        except Exception as e:
            return {}, f'所有读取方式均失败。请完全关闭 115Chrome 后重试。\n错误: {e}'

    try:
        cur = conn.cursor()
        cur.execute('SELECT name, encrypted_value FROM cookies WHERE host_key LIKE "%dpdns%"')
        rows = cur.fetchall()
    finally:
        conn.close()
        if tmp_db.exists():
            try:
                os.unlink(tmp_db)
            except OSError:
                pass

    if not rows:
        return {}, f'数据库读取成功（{method}），但未找到 dpdns cookie。请确认已在 115 浏览器登录 ltxlib.dpdns.org。'

    master_key = get_master_key()
    cookies = {}
    for name, enc_val in rows:
        try:
            cookies[name] = aes_gcm_decrypt(master_key, enc_val)
        except Exception:
            pass

    if not cookies:
        return {}, f'读取到 {len(rows)} 条 cookie 但全部解密失败。'

    return cookies, f'成功（{method}），读取到 {len(cookies)} 个 cookie'


# ===== 识别账号 =====
def identify_owner(cookies: dict) -> tuple[str | None, dict | None, str]:
    """用 me() 接口识别 cookie 属于哪个账号。返回 (email, me_data, error)。"""
    cookie_str = '; '.join(f'{k}={v}' for k, v in cookies.items())
    try:
        from scripts.ltx_claim.transport import LtxOriginClient
        client = LtxOriginClient('https://ltxlib.dpdns.org', verified_cookie=cookie_str)
        client.ensure_crypto_session()
        me = client.me()
        if me.get('authenticated'):
            return me.get('email'), me, ''
        else:
            return None, None, 'me() 返回 authenticated=false（cookie 未登录）'
    except Exception as e:
        return None, None, f'me() 调用失败: {e}'


# ===== 导出 TXT =====
# 输出到项目内 ltx_claim_local/cookies_txt/（已验证可写）
OUTPUT_DIR = PROJECT_ROOT / 'ltx_claim_local' / 'cookies_txt'


def export_txt(cookies: dict, email: str, me: dict) -> str:
    """导出 cookie 到 TXT 文件。返回文件路径。"""
    out_dir = OUTPUT_DIR
    out_dir.mkdir(parents=True, exist_ok=True)

    timestamp = time.strftime('%Y%m%d_%H%M%S')
    safe_email = email.replace('@', '_at_').replace('.', '_')
    filename = f'ltx_cookie_{safe_email}_{timestamp}.txt'
    filepath = out_dir / filename

    q = me.get('resourceQuota', {}) if me else {}

    lines = [
        f'email: {email}',
        f'exported_at: {time.strftime("%Y-%m-%d %H:%M:%S")}',
        f'quota_used: {q.get("used", "?")}',
        f'quota_limit: {q.get("limit", "?")}',
        f'quota_remaining: {q.get("remaining", "?")}',
        f'',
        f'cf_clearance: {cookies.get("cf_clearance", "")}',
        f'ltx_c: {cookies.get("ltx_c", "")}',
        f'ltx_crypto: {cookies.get("ltx_crypto", "")}',
        f'ltx_pass: {cookies.get("ltx_pass", "")}',
        f'ltx_u: {cookies.get("ltx_u", "")}',
    ]
    filepath.write_text('\n'.join(lines), encoding='utf-8')
    return str(filepath)


# ===== Tkinter GUI =====
def run_gui():
    import tkinter as tk
    from tkinter import ttk, messagebox

    root = tk.Tk()
    root.title('LTX Cookie 提取工具')
    root.geometry('680x520')
    root.resizable(True, True)

    # 状态变量
    state = {
        'cookies': {},
        'email': None,
        'me': None,
        'stop_flag': False,   # 停止自动重试
        'retry_count': 0,     # 当前重试次数
    }

    # ---- 标题 ----
    title_label = ttk.Label(root, text='LTX Cookie 提取工具', font=('Microsoft YaHei', 16, 'bold'))
    title_label.pack(pady=10)

    hint_label = ttk.Label(
        root,
        text='请先在 115 浏览器登录目标账号，然后点"开始自动读取"（失败会自动重试直到成功）',
        font=('Microsoft YaHei', 10),
        foreground='gray'
    )
    hint_label.pack(pady=5)

    # ---- 按钮区（先创建按钮占位，回调里才能引用） ----
    btn_frame = ttk.Frame(root)
    btn_frame.pack(pady=10)

    read_btn = ttk.Button(btn_frame, text='开始自动读取')
    stop_btn = ttk.Button(btn_frame, text='停止', state='disabled')
    export_btn = ttk.Button(btn_frame, text='确认并导出 TXT', state='disabled')

    # ---- 状态显示区 ----
    status_frame = ttk.LabelFrame(root, text='读取状态', padding=10)
    status_frame.pack(fill='both', expand=True, padx=20, pady=5)

    status_text = tk.Text(status_frame, height=18, width=70, font=('Consolas', 10))
    status_text.pack(fill='both', expand=True)
    status_text.insert('end', '尚未读取。请先在 115 浏览器登录账号，然后点"开始自动读取"。\n')
    status_text.config(state='disabled')

    def update_status(text: str):
        status_text.config(state='normal')
        status_text.delete('1.0', 'end')
        status_text.insert('end', text)
        status_text.config(state='disabled')

    def on_read():
        """开始自动读取：失败自动重试直到成功或用户点停止"""
        state['stop_flag'] = False
        state['retry_count'] = 0
        state['cookies'] = {}
        state['email'] = None
        state['me'] = None

        read_btn.config(state='disabled')
        stop_btn.config(state='normal')
        export_btn.config(state='disabled')
        update_status('⏳ 开始自动读取...（失败会每 5 秒自动重试）')

        def worker():
            while not state['stop_flag']:
                state['retry_count'] += 1
                t0 = time.time()

                # 读取数据库
                cookies, msg = read_cookies_from_chrome()
                t1 = time.time()

                if not cookies:
                    # 数据库读取失败，5 秒后重试
                    root.after(0, lambda m=msg, db_t=t1-t0: _retry(f'第 {state["retry_count"]} 次尝试失败（数据库 {db_t:.1f}s）\n{m}\n\n5 秒后自动重试...'))
                    time.sleep(5)
                    continue

                # 识别账号
                email, me, err = identify_owner(cookies)
                t2 = time.time()

                if err:
                    # cookie 读到了但识别失败，可能是人机验证没过，5 秒后重试
                    root.after(0, lambda e=err, m=msg, db_t=t1-t0, n_t=t2-t1: _retry(f'第 {state["retry_count"]} 次：Cookie 读取成功（数据库 {db_t:.1f}s），但账号识别失败（网络 {n_t:.1f}s）\n{m}\n\n{e}\n\n5 秒后自动重试...'))
                    time.sleep(5)
                    continue

                # 成功
                root.after(0, lambda c=cookies, m=msg, em=email, md=me, db_t=t1-t0, n_t=t2-t1: _done(c, m, em, md, db_t, n_t))
                return

            # 用户点了停止
            root.after(0, _stopped)

        def _retry(text):
            update_status(text)

        def _stopped():
            update_status('已停止自动重试。')
            read_btn.config(state='normal')
            stop_btn.config(state='disabled')
            export_btn.config(state='disabled')

        def _done(cookies, msg, email, me, db_time, net_time):
            state['cookies'] = cookies
            state['email'] = email
            state['me'] = me
            state['stop_flag'] = True

            q = me.get('resourceQuota', {})
            lines = [
                f'✅ 第 {state["retry_count"]} 次尝试成功（数据库 {db_time:.1f}s，网络识别 {net_time:.1f}s）\n{msg}\n',
                f'━━━━━━━━━━━━━━━━━━━━━━━━━━',
                f'账号 email: {email}',
                f'当前配额: {q.get("used")}/{q.get("limit")} (剩余 {q.get("remaining")})',
                f'━━━━━━━━━━━━━━━━━━━━━━━━━━',
                f'已读取的 cookie 字段:',
            ]
            for name in ['cf_clearance', 'ltx_c', 'ltx_crypto', 'ltx_pass', 'ltx_u']:
                if name in cookies:
                    val = cookies[name]
                    fp = hashlib.sha256(val.encode()).hexdigest()[:8]
                    lines.append(f'  ✓ {name:15s} 长度 {len(val):4d}  指纹 {fp}')
                else:
                    lines.append(f'  ✗ {name:15s} 缺失')

            lines.append(f'\n━━━━━━━━━━━━━━━━━━━━━━━━━━')
            lines.append(f'如果信息无误，点"确认并导出 TXT"')
            update_status('\n'.join(lines))
            read_btn.config(state='normal')
            stop_btn.config(state='disabled')
            export_btn.config(state='normal')

        threading.Thread(target=worker, daemon=True).start()

    def on_stop():
        state['stop_flag'] = True

    def on_export():
        if not state['cookies'] or not state['email']:
            messagebox.showwarning('提示', '请先点"开始自动读取"并确认账号识别成功')
            return

        try:
            filepath = export_txt(state['cookies'], state['email'], state['me'])
        except Exception as e:
            messagebox.showerror('导出失败', f'写入文件时出错:\n{e}\n\n请检查目录权限。')
            return

        messagebox.showinfo(
            '导出成功',
            f'Cookie 已导出到:\n{filepath}\n\n下一步:\n1. 在 115 浏览器退出当前账号\n2. 登录下一个账号\n3. 点"开始自动读取"→"确认并导出"\n\n全部导完后，把桌面 ltx_cookies_txt 目录下所有 txt 发给助手。'
        )

        # 重置状态
        state['cookies'] = {}
        state['email'] = None
        state['me'] = None
        export_btn.config(state='disabled')
        update_status('已导出。请退出当前账号，登录下一个账号后重新点"开始自动读取"。')

    # 绑定按钮回调并显示
    read_btn.config(command=on_read)
    stop_btn.config(command=on_stop)
    export_btn.config(command=on_export)
    read_btn.pack(side='left', padx=10)
    stop_btn.pack(side='left', padx=10)
    export_btn.pack(side='left', padx=10)

    # ---- 底部提示 ----
    footer_label = ttk.Label(
        root,
        text='输出目录: E:\\git\\my-ltx-hub\\ltx_claim_local\\cookies_txt\\',
        font=('Microsoft YaHei', 9),
        foreground='gray'
    )
    footer_label.pack(pady=5)

    root.mainloop()


if __name__ == '__main__':
    run_gui()
