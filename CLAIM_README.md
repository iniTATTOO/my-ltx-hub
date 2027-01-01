# LTX 资源目录站 · Claim 工作流说明

> 项目仓库：`E:\git\my-ltx-hub`
> 线上站点：https://initattoo-ltx.pages.dev/
> 原站数据源：https://ltxlib.dpdns.org
> 每日额度：每账号 120 条 ed2k 链接，UTC+8 每日 0 点重置

---

## 一、你需要知道的三件事

1. **你现在拥有 67 个账号**（163/qq/gmail），每个账号每天 120 条免费链接
2. **链接在原站是"现领现给"的**——前端 `catalog.json` 里不直接存链接，每次复制时通过 `/api/resources/claim` 接口申请，同时按 IP/账号记账
3. **你自己的账号 `1150717931@qq.com` 已被白名单豁免**（无限量），其他访问者仍受每日 60 条游客限制

---

## 二、一键脚本速查表（全部在 `scripts\bat\` 目录下）

| 脚本 | 用途 | 什么时候跑 |
|------|------|----------|
| 🟦 [01_刷新cookie.bat](file:///E:/git/my-ltx-hub/scripts/bat/01_刷新cookie.bat) | 从浏览器 profile 提取最新 cookie | 报 403 时 / 每日跑 claim 前 |
| 🟦 [02_跑claim领链接.bat](file:///E:/git/my-ltx-hub/scripts/bat/02_跑claim领链接.bat) | 批量补完剩余候选链接 | 手动想多领一些时 |
| 🟦 [03_同步并推送.bat](file:///E:/git/my-ltx-hub/scripts/bat/03_同步并推送.bat) | 重建 catalog + git 推到 Pages | claim 跑完后立即跑 |
| 🟦 [04_一键全流程.bat](file:///E:/git/my-ltx-hub/scripts/bat/04_一键全流程.bat) | cookie + claim + 同步一条龙 | **每日定时任务用这个** |
| 🟦 [05_登录新账号.bat](file:///E:/git/my-ltx-hub/scripts/bat/05_登录新账号.bat) | 弹独立浏览器登录新账号 | 想新增账号时 |
| 🟦 [06_处理403异常.bat](file:///E:/git/my-ltx-hub/scripts/bat/06_处理403异常.bat) | 自动开浏览器 + 清理异常 | claim 报"请完成人机验证"时 |
| 🟦 [07_本地自动同步.bat](file:///E:/git/my-ltx-hub/scripts/bat/07_本地自动同步.bat) | 检测 movies.json/catalog.json 更新，自动拉取合并推送 | **定时任务 / 手动同步** |

### Python 脚本

| 脚本 | 用途 |
|------|------|
| 🐍 [local_sync.py](file:///E:/git/my-ltx-hub/scripts/local_sync.py) | 本地自动同步主脚本（被 07 bat 调用） |

---

## 三、日常使用流程

### 场景 A：手动跑一次完整流程

1. 双击 [04_一键全流程.bat](file:///E:/git/my-ltx-hub/scripts/bat/04_一键全流程.bat)
2. 等 3~5 分钟（如果候选多可能 30 分钟）
3. 浏览器打开 https://initattoo-ltx.pages.dev/ 看新链接

### 场景 B：只跑 claim，不同步

1. 双击 [02_跑claim领链接.bat](file:///E:/git/my-ltx-hub/scripts/bat/02_跑claim领链接.bat)
2. 跑完后双击 [03_同步并推送.bat](file:///E:/git/my-ltx-hub/scripts/bat/03_同步并推送.bat)

### 场景 C：新增账号

1. 双击 [05_登录新账号.bat](file:///E:/git/my-ltx-hub/scripts/bat/05_登录新账号.bat)
2. 输入邮箱 → 弹出浏览器 → 手动登录 → 关浏览器
3. 脚本自动提取 cookie，账号入库

### 场景 D：本地与远端同步（Action 跑过后）

1. 双击 [07_本地自动同步.bat](file:///E:/git/my-ltx-hub/scripts/bat/07_本地自动同步.bat)
2. 脚本自动检测本地/远端差异，执行 pull/push/merge
3. 如果 movies.json 条目数变化，自动重建 catalog.json

---

## 四、定时任务

### 4.1 Claim 定时（每日 0/6/12/18 自动领链接）

**管理员 CMD 里执行**（只需要跑一次）：

```cmd
schtasks /create /tn "LTX_Claim_每日0点" /tr "E:\git\my-ltx-hub\scripts\bat\04_一键全流程.bat --silent" /sc daily /st 00:00 /rl HIGHEST
schtasks /create /tn "LTX_Claim_每日6点" /tr "E:\git\my-ltx-hub\scripts\bat\04_一键全流程.bat --silent" /sc daily /st 06:00 /rl HIGHEST
schtasks /create /tn "LTX_Claim_每日12点" /tr "E:\git\my-ltx-hub\scripts\bat\04_一键全流程.bat --silent" /sc daily /st 12:00 /rl HIGHEST
schtasks /create /tn "LTX_Claim_每日18点" /tr "E:\git\my-ltx-hub\scripts\bat\04_一键全流程.bat --silent" /sc daily /st 18:00 /rl HIGHEST
```

### 4.2 本地同步定时（每小时自动检测 Action 更新）

```cmd
schtasks /create /tn "LTX_本地自动同步" /tr "E:\git\my-ltx-hub\scripts\bat\07_本地自动同步.bat --silent" /sc hourly /st 08:00 /rl HIGHEST
```

### 查看/删除任务

```cmd
:: 查看所有 LTX 任务
schtasks /query /tn "LTX_*"

:: 删除某个任务
schtasks /delete /tn "LTX_Claim_每日0点" /f
```

---

## 五、异常处理方案

### 5.1 403 异常（cf_clearance 过期）

**症状**：

```
[runner] xxx@qq.com 本次领 0 条, 原因: 查配额失败: HTTP 403 verify: 请先完成人机验证
[runner] 已生成异常回执: E:\git\my-ltx-hub\ltx_claim_local\state\账号异常_xxx.txt
```

**一键处理**：双击 [06_处理403异常.bat](file:///E:/git/my-ltx-hub/scripts/bat/06_处理403异常.bat)

**手动处理**（如果 bat 不灵）：

1. 打开 **115 浏览器**（UA 必须是 Chrome/125，不能用普通 Chrome）
2. 访问 https://ltxlib.dpdns.org
3. 等 Cloudflare Turnstile 自动过（约 5 秒）
4. **按 F5 刷新页面**（这步关键：让 cf_clearance 重新生成）
5. 关闭浏览器
6. 双击 [01_刷新cookie.bat](file:///E:/git/my-ltx-hub/scripts/bat/01_刷新cookie.bat)
7. 再跑 [02_跑claim领链接.bat](file:///E:/git/my-ltx-hub/scripts/bat/02_跑claim领链接.bat)

---

### 5.2 movies.json 被 Action 覆盖回旧版（17137 → 12036）

**症状**：

- Action 跑完后，GitHub 上 movies.json 条目数突然变少
- 你的 claim 领的 ed2k 链接消失

**根因**：claim 的 `store.py` 把 CSV 的 `added_at` 写成字符串（如 `'2026-12-28'`），但 movies.json 标准是数字时间戳。`fill_javdb_gaps.py` 遇到字符串直接 `int()` 崩溃 → Action `continue-on-error: true` 继续跑 → 后续脚本异常 → 你的条目被过滤掉。

**已修复**（2027-01-01）：

- ✅ `store.py` 代码已改：以后 claim 自动把日期字符串转数字时间戳
- ✅ 已有 5101 条 `added_at` 已批量修复

**如果再次发生**，手动恢复：

```powershell
cd E:\git\my-ltx-hub
# 从 git 历史恢复（找最近一次有 17137 条的 commit）
git log --oneline -- data/movies.json
git checkout <commit-sha> -- data/movies.json
python scripts/build_catalog.py
git add data/movies.json data/catalog.json
git commit -m "restore movies.json"
git push origin main
```

---

### 5.3 git push 被拒（non-fast-forward）

**症状**：`git push` 报错 `! [rejected] main -> main (non-fast-forward)`

**原因**：远端有你本地没有的提交（Action 自动跑过 sync.yml）

**一键处理**：双击 [03_同步并推送.bat](file:///E:/git/my-ltx-hub/scripts/bat/03_同步并推送.bat)（内置 `-X ours`）

**手动处理**：

```powershell
cd E:\git\my-ltx-hub
git pull origin main --no-rebase -X ours
git push origin main
```

> `-X ours` = 本地优先：保住你的 claim 链接，Action 补的元数据可能被覆盖。

---

### 5.4 claim 跑完但 movies.json 没变

**症状**：claim 日志显示"本次领 0 条"，剩余候选数不变

**原因**：剩余候选都是原站已下架的 code（query 返回 0 条 item）

**处理**：这是正常现象，不是 bug。等 liqman CSV 更新后会自动出现新候选。

---

### 5.5 双击 bat 报"找不到路径"

**症状**：`can't open file 'scriptsltx_claimprofile_manager.py'`

**原因**：在 PowerShell 里手动跑了 CMD 语法的命令

**处理**：bat 文件本身是 CMD 语法，双击运行没问题。不要在 PowerShell 里手动敲 bat 里的命令。

---

### 5.6 Python 报 `ValueError: invalid literal for int() with base 10: '2026-12-28'`

**症状**：某个 sync 脚本崩溃，报 added_at 类型错误

**原因**：movies.json 里有条目的 `added_at` 是字符串不是数字

**处理**：已修复（见 5.2）。如果再次发生，跑一次修复脚本：

```powershell
cd E:\git\my-ltx-hub
python -c "
import json
from datetime import datetime, timezone
d = json.load(open('data/movies.json', encoding='utf-8'))
fixed = 0
for it in d['items']:
    aa = it.get('added_at')
    if isinstance(aa, str) and aa.strip():
        try:
            dt = datetime.strptime(aa.strip(), '%Y-%m-%d').replace(tzinfo=timezone.utc)
            it['added_at'] = int(dt.timestamp())
            fixed += 1
        except:
            it['added_at'] = 0
print(f'修复: {fixed} 条')
json.dump(d, open('data/movies.json','w',encoding='utf-8'), ensure_ascii=False, separators=(',',':'))
"
```

---

## 六、关键文件速查

| 文件/目录 | 用途 | 提交 git？ |
|----------|------|-----------|
| `accounts.json` | 67 个账号凭证 + cookie（已 .gitignore） | ❌ |
| `data/movies.json` | 主数据库（17137 条） | ✅ |
| `data/catalog.json` | 前端用的精简版 | ✅ |
| `ltx_claim_local/links/*.csv` | 每账号领取记录 | ❌ |
| `ltx_claim_local/state/*.txt` | 每日报告 + 异常回执 | ❌ |
| `ltx_profiles/<email>/` | 每账号独立浏览器 profile | ❌ |
| `scripts/ltx_claim/*.py` | claim 模块源码 | ✅ |
| `scripts/local_sync.py` | 本地自动同步脚本 | ✅ |
| `scripts/build_catalog.py` | movies.json → catalog.json | ✅ |
| `scripts/bat/*.bat` | 一键启动脚本 | ✅ |

---

## 七、常见问题

### Q1：想加更多白名单账号

编辑 `functions/_lib/orig_api.js` 第 2700 行：

```js
const UNLOCKED_ACCOUNT_EMAILS = new Set([
  '1150717931@qq.com',
  'another@gmail.com',   // ← 加在这里
]);
```

然后 `git add functions/_lib/orig_api.js && git commit -m "add whitelist" && git push`。

### Q2：想加 IP 白名单（不用登录就无限量）

编辑 `functions/_lib/orig_api.js` 第 2706 行：

```js
const UNLOCKED_CLIENT_IPS = new Set([
  '203.0.113.10',   // ← 你的公网 IPv4
]);
```

查公网 IP：浏览器打开 https://ifconfig.me

### Q3：Action 跑过后 movies.json 变了怎么办

双击 [07_本地自动同步.bat](file:///E:/git/my-ltx-hub/scripts/bat/07_本地自动同步.bat)，它会自动检测并合并。

---

## 八、性能参考

| 场景 | 耗时 |
|------|------|
| 单账号 120 额度 | 25~30 秒 |
| 67 账号全跑 | 25~30 分钟 |
| 369 候选（小批量） | 3~5 分钟 |
| build_catalog.py | 10~20 秒 |
| git push | 5~10 秒 |
| Cloudflare Pages 部署 | 1~2 分钟 |
| local_sync.py 检测 | 2~5 秒 |

---

## 九、技术细节

### claim 流程

```
浏览器复制链接
  ↓
前端 POST /api/resources/claim {code, resourceId}
  ↓
Pages Function 读 KV 里 claimq:<day>:<uid或ip> 计数器
  ↓
判断 tier（游客 60 / Lv.1=120 / Lv.6=无限）
  ↓
未超配额 → 从 movies.json 拿 link 返回 + KV 计数 +1
超配额 → 返回 429 "今日下载额度已用完"
```

### 白名单豁免原理

在 `orig_api.js` 里给 `accountQuotaTier()` 加了邮箱白名单判断：命中 → 直接返回 tier=6（unlimited），跳过配额检查。

### local_sync.py 合并策略

```
git fetch origin main
  ↓
对比本地 HEAD vs 远端 HEAD
  ├─ 相同：退出
  ├─ 本地领先：git push
  ├─ 远端领先：git pull --no-rebase -X ours
  └─ 分叉：git pull --no-rebase -X ours
  ↓
pull 后 movies.json 条目数变了？
  ├─ 是：build_catalog.py + commit + push
  └─ 否：跳过
```

---

**文档版本：v2.0 · 2027-01-01**
**有问题随时找 TRAE 助手。**
