# LTX 资源库 · 项目总览

> 面向**新接手的 AI / 开发者**的项目说明。本文件合并了 claim 模块、m3u8 爬虫、数据管线、定时任务、异常处理的全部知识。
>
> 部署地址：https://initattoo-ltx.pages.dev/
> 最后更新：2027-01-02

---

## 1. 这是什么

`E:\git\my-ltx-hub` 是一个对 `ltxlib.dpdns.org` 的技术复刻站，部署在 **Cloudflare Pages**（项目名 `initattoo-ltx`）。

核心特点：

- 数据是**静态 JSON**（`data/movies.json`），无需数据库
- 前端是原站编译产物 + 一个自建的 `v2` 精简页
- 只收录**有真实下载链接**的作品（ed2k / magnet / m3u8）
- 有独立的 `E:\git\hsck` 爬虫项目，为站点持续补充 m3u8（HLS）直链资源
- 有 claim 模块，通过原站 API 批量领取 ed2k 链接

---

## 2. 目录结构

```
E:\git\my-ltx-hub\          # 主仓库（分支 main）
├── data\                   # 主数据源
│   ├── movies.json         # 主数据库，19814 条，34 列
│   ├── catalog.json        # 构建产物，~21MB，前端/API 用
│   ├── chunks\             # 构建产物，34 个分片（每片 600 条）
│   ├── movies-manifest.json# 分片清单
│   ├── code-index.json     # 番号索引
│   └── *-cache.json        # 各数据源抓取缓存
├── covers\                 # 站内封面（<番号>.jpg，1820 张）
├── functions\              # Cloudflare Pages Functions
│   ├── [[path]].js         # 主路由 / SSR
│   ├── api\                # m3u8 / hls-codes / img 代理
│   ├── dl\[name].js        # /dl/<番号> → 302 跳转
│   └── _lib\               # gate / catalog / ssr / 加密 API
├── scripts\               # 数据管线与抓取脚本
│   ├── update_m3u8.ps1     # ★ m3u8 一键更新
│   ├── local_merge_mirrors.py  # ★ 镜像合并一键脚本
│   ├── local_sync.py       # ★ 本地↔远端同步
│   ├── ltx_claim\          # claim 模块（领 ed2k 链接）
│   ├── bat\                # Windows bat 启动器（01-08）
│   ├── merge_hsck_m3u8.py  # CSV → movies.json
│   ├── fill_javdb_gaps.py  # javdb 元数据补齐
│   ├── fill_javbus_gaps.py # javbus 元数据补齐
│   ├── normalize_link_flags.py  # 管线 1
│   ├── normalize_resources.py   # 管线 2
│   ├── gen_chunks.py       # 管线 3
│   ├── gen_code_index.py   # 管线 4
│   ├── gen_rss.py          # 管线 5
│   └── build_catalog.py    # 管线 6
├── ssr\shell.html          # 静态壳（首页无参数时返回）
├── ltx-hls-badge.js        # HLS 角标 + 复制按钮接管
├── v2.html / v2.js         # 自建精简页
└── ltx_claim_local\        # 本地凭证（.gitignore，不提交）
    ├── accounts.json       # 67 个账号
    ├── cookies_txt\        # GUI 导出的 cookie
    ├── links\              # 每账号领过的 CSV
    └── state\             # 配额/报告/异常回执

E:\git\hsck\                # 独立爬虫项目（不在主仓库）
├── config.py               # 站点、并发、限速
├── spider.py               # 列表页 + 详情页抓取
├── fill_size.py            # m3u8 size 估算
├── output\                 # CSV 产出
└── state\
    ├── done_codes.txt      # 断点续传（1830 个）
    └── size_cache.json
```

---

## 3. 数据流（两条线汇入同一个管线）

```
┌─ claim 线（ed2k）──────────────────────────┐
│ liqman CSV（5856 条无链接 code）            │
│   ↓                                        │
│ 原站 claim API（/api/resources/claim）      │
│   ↓                                        │
│ 账号池（67 个，每账号 120 条/日）          │
│   ↓                                        │
│ 写入 movies.json（ed2k 链接）              │
└──────────────────────────────────────────────┘
                     ↓
┌─ m3u8 线（HLS）───────────────────────────┐
│ hsck 站点（只抓「新版破解」前缀）           │
│   ↓ spider.py（连续 3 页无新候选即停）      │
│ hsck_qp_new_<时间戳>.csv（34 列）           │
│   ↓ fill_size.py（时长×码率÷8）            │
│   ↓ localize_m3u8_covers.py（curl 下载封面）│
│ merge_hsck_m3u8.py → movies.json            │
│   （只追加新番号，已有条目零改动）          │
└──────────────────────────────────────────────┘
                     ↓
         统一数据管线（顺序固定，缺一不可）
  normalize_link_flags → normalize_resources
  → gen_chunks → gen_code_index → gen_rss
  → build_catalog
                     ↓
    catalog.json + chunks/ + code-index.json
                     ↓
    git push（origin + legacy 分批）
                     ↓
         Cloudflare Pages 自动部署
```

---

## 4. 一键脚本总表

| 脚本 | 用途 | 触发方式 | 关键参数 |
|------|------|---------|---------|
| `scripts/update_m3u8.ps1` | m3u8 全流程（爬虫→合并→管线→推送） | 手动 / 定时 | `-SkipCrawl` / `-NoPush` / `-Deploy` |
| `scripts/bat/04_full_flow.bat` | claim 全流程（cookie→领链接→推送） | 双击 | 无 |
| `scripts/bat/08_merge_mirrors.bat` | 合并 GitHub 镜像（只增不删） | 双击 | 无 |
| `scripts/bat/07_auto_sync.bat` | 本地↔远端同步（检测差异自动合并） | 双击 / 每小时定时 | `--silent` |
| `scripts/bat/06_fix_403.bat` | 403 Turnstile 一键恢复 | 双击 | 无 |
| `scripts/bat/05_login_new.bat` | 新账号登录（弹独立浏览器） | 双击 | 无 |
| `scripts/local_merge_mirrors.py` | 镜像合并主脚本 | 命令行 | `--dry-run` |
| `scripts/local_sync.py` | 本地同步主脚本 | 命令行 | `--dry-run` |

### 4.1 m3u8 一键更新

```powershell
cd E:\git\my-ltx-hub
.\scripts\update_m3u8.ps1
```

脚本自动完成：禁用定时任务 → 爬 hsck → 补 size → 下载封面 → 合并 movies.json → 重跑数据管线 → 恢复定时任务 → 分批推送两个仓库。

### 4.2 claim 一键领链接

```cmd
双击 E:\git\my-ltx-hub\scripts\bat\04_full_flow.bat
```

自动完成：提取 cookie → 跑 claim → 重建 catalog → git push。

### 4.3 镜像合并（只增不删）

```cmd
双击 E:\git\my-ltx-hub\scripts\bat\08_merge_mirrors.bat
```

6 步流水线：liqman CSV → GitHub 镜像合并 → 校正 hasLink → 补 resources → 清理演员 → 重建 catalog。

---

## 5. 定时任务（Windows schtasks）

| 任务名 | 频率 | 作用 | 注意 |
|--------|------|------|------|
| `LTX_本地自动同步` | 每小时 | 本地/远端自动合并 + commit + push | **跑写 movies.json 脚本前必须禁用** |
| `LTX_javdb_2330` | 每日 23:30 | javdb 元数据补齐 | 需开机 + **关代理**（日本 IP 被封） |
| claim 四档 | 0/6/12/18 UTC+8 | 领剩余候选 | 可选，手动也能跑 |

### 管理命令

```powershell
# 查看任务状态
schtasks /Query /TN "LTX_本地自动同步" /FO LIST

# 禁用（跑写 movies.json 脚本前）
schtasks /Change /TN "LTX_本地自动同步" /DISABLE

# 启用
schtasks /Change /TN "LTX_本地自动同步" /ENABLE

# 手动触发一次
schtasks /Run /TN "LTX_本地自动同步"
```

### 创建 claim 四档定时（可选）

管理员 CMD：
```cmd
schtasks /create /tn "LTX_Claim_0" /tr "E:\git\my-ltx-hub\scripts\bat\04_full_flow.bat" /sc daily /st 00:00 /rl HIGHEST
schtasks /create /tn "LTX_Claim_6" /tr "E:\git\my-ltx-hub\scripts\bat\04_full_flow.bat" /sc daily /st 06:00 /rl HIGHEST
schtasks /create /tn "LTX_Claim_12" /tr "E:\git\my-ltx-hub\scripts\bat\04_full_flow.bat" /sc daily /st 12:00 /rl HIGHEST
schtasks /create /tn "LTX_Claim_18" /tr "E:\git\my-ltx-hub\scripts\bat\04_full_flow.bat" /sc daily /st 18:00 /rl HIGHEST
```

---

## 6. 两个仓库

| remote | 仓库 | 叫法 | 用途 |
|--------|------|------|------|
| `origin` | `iniTATTOO/initattoo-ltx` | **私人备份仓** | 部署来源（Cloudflare Pages） |
| `legacy` | `iniTATTOO/my-ltx-hub` | **公共仓** | 公开仓库 |
| `msinc` | `msinc1228/my-ltx-hub` | 上游参考 | 只增补，禁止覆盖 |

### 推送注意事项

1. **单次 push >30MB 会 408 超时**，必须分批推
2. **禁止 `git push -f`**，远端有新提交时用 `git pull --no-rebase -X ours` 合并
3. **两个仓库都要推**：`git push origin main` + `git push legacy main`
4. `update_m3u8.ps1` 已内置分组推送逻辑（脚本→封面每批 600 张→movies.json→catalog/chunks）

---

## 7. 必须知道的坑（15 条）

### 7.1 绝不能 `wrangler pages deploy .`

仓库里有 `ltx_profiles/`（35153 个文件，**包含账号 cookie**）和 `accounts.json`。直接部署会：
- 超过 Pages 20000 文件上限直接失败
- 把 cookie 公开到线上

**只能部署 `_deploy` 目录**（由 `_mkdeploy*.ps1` 生成，已排除敏感文件，约 1900 文件 / 157MB）。

### 7.2 单次 git push 超过约 30MB 会 408

现象：`RPC failed; HTTP 408` 或 `Empty reply from server`。

做法：分批发。库存脚本 `update_m3u8.ps1` 已内置分组。手工时：

```powershell
git config http.postBuffer 524288000
git config http.version HTTP/1.1
$lines = Get-ChildItem covers -Filter *.jpg | Sort-Object Name | Select-Object -Skip 0 -First 600 | ForEach-Object { "covers/" + $_.Name }
[System.IO.File]::WriteAllLines("$env:TEMP\b1.txt", $lines)  # 必须写无 BOM
git add --pathspec-from-file="$env:TEMP\b1.txt"
```

### 7.3 定时任务会跟脚本抢 movies.json

`LTX_本地自动同步` 每小时跑一次，会写 `movies.json` 并自动 commit+push。

现象：脚本报 `PermissionError`；或 push 时报 `Updates were rejected`。

做法：**跑任何写 movies.json 的脚本前先禁用，跑完恢复**：

```powershell
schtasks /Change /TN "LTX_本地自动同步" /DISABLE
# ... 干活 ...
schtasks /Change /TN "LTX_本地自动同步" /ENABLE
```

万一已经分叉：`git fetch origin` → `git reset --soft origin/main` → `git reset` → 重新分批提交。

### 7.4 hsck 图床只能用 curl 下载

图床是裸 IP：`https://23.225.11.173:8443/...`。

| 方式 | 结果 |
|------|------|
| 浏览器直连 | 200 正常 |
| Cloudflare Workers（`/api/img` 代理） | **502 upstream failed** |
| Python requests / urllib | `SSLError: UNEXPECTED_EOF_WHILE_READING` |
| **curl.exe** | **200 正常** |

所以：封面一律先下载到站内 `covers/<番号>.jpg`，`cover` 字段写 `/covers/xxx.jpg`；`localize_m3u8_covers.py` 内部固定用 `curl.exe`，**不要改回 requests**。

### 7.5 PowerShell 5 读无 BOM 的 UTF-8 脚本会乱码报错

现象：`字符串缺少终止符` / `意外的标记 }`，但文件看起来完全正常。

做法：`[System.IO.File]::WriteAllText($p, $content, (New-Object System.Text.UTF8Encoding($true)))`（写成 UTF-8 **with BOM**）。所有中文 PowerShell 脚本都要这样。

### 7.6 不要用 `Stop-Process` 无差别杀 python

会连带杀掉其他正在跑的任务。必须先用 `Get-CimInstance Win32_Process -Filter "Name='python.exe'"` 看 `CommandLine` 确认是哪个脚本，再按精确 PID 停。

### 7.7 不要中途 kill javdb 补齐脚本

它只在结束时统一写 `movies.json`，中途 kill 会丢掉整轮抓取结果（缓存除外）。要用 `--budget` 让它自己停。

### 7.8 javdb 抓取：镜像要少不要多

`BASES` 只保留最快的 3 个（`javdb585 / 583 / 582`），`FETCH_TIMEOUT = 10`，并且有熔断（同一镜像连续失败 3 次即本次运行内禁用）。

原因：候选番号里大量在 javdb 上**根本不存在**，每多挂一个镜像就多一轮注定失败的请求。加镜像会变慢，不是变快。

### 7.9 首页 SSR 会超时

`/` 无参数时直接返回静态壳（`ssr/shell.html`），由 `v2.js` 客户端拉 chunks 渲染。数据量到 2 万条后，SSR 全量渲染 TTFB 5.8s 起、最坏 120s 超时。**不要改回 SSR**。

### 7.10 m3u8 文件改名做不到

光鸭（迅雷系）云添加**不读** URL 末段、不读 `Content-Disposition`，只用内部固定规则命名。`/dl/<番号 标题>` 路由保留 302 跳转（不是为了改名，是为了有个带标题的入口地址）。**代理模式（200 直出）已废弃**——它会把全部分片经 Cloudflare 中转，产生巨额 Pages 带宽，而收益为零。

### 7.11 缓存分层

`_headers` 里 `/v2.js` 是 `no-cache`，`/*.js` 是 7 天缓存。改 `v2-filter.js` 这类带 7 天缓存的脚本时，**必须同步升版本号**（`v2.html` 里 `?v=3` → `?v=4`），否则用户拿到旧文件。

### 7.12 claim 403 Turnstile

现象：claim 时报 `HTTP 403 verify: 请先完成人机验证`。

根因：`cf_clearance` cookie 过期（有效期仅数小时，绑定 IP 和浏览器 UA）。

解决：
1. 用 **115 浏览器**打开 https://ltxlib.dpdns.org
2. 等页面加载完（弹 Cloudflare 验证就过一下）
3. **F5 刷新一次**（让 cf_clearance 重新生成）
4. 终端跑 `python scripts/ltx_claim/profile_manager.py extract-all`
5. 或双击 `06_fix_403.bat` 一键恢复

### 7.13 git push 被拒（远端有新提交）

现象：`! [rejected] main -> main (fetch first)`。

根因：定时任务或其他仓库先推了。

解决：
```bash
git pull origin main --no-rebase -X ours
git push origin main
git pull legacy main --no-rebase -X ours
git push legacy main
```

**禁止 `git push -f`**。

### 7.14 added_at 类型错（字符串 vs 数字）

现象：GitHub Action 跑 sync.yml 后 movies.json 被重置回旧数据。

根因：claim 的 `store.py` 把 liqman CSV 的 `added_at`（如 `'2026-12-28'`）直接抄到 movies.json，但 movies.json 标准是数字时间戳。`fill_javdb_gaps.py` 遇到字符串直接 `int()` 崩溃 → Action `continue-on-error: true` 继续跑 → 后续脚本异常 → 条目被过滤。

修复：
- 已有字符串：跑一次修复脚本转成数字
- `store.py` 代码：以后 claim 自动把日期字符串转数字时间戳（已修复）

### 7.15 bat 中文路径报错

现象：双击 bat 报 `'p0..\..' 不是内部或外部命令`。

根因：bat 文件是 UTF-8 编码，但 CMD 用 GBK（936 代码页）解析，中文字符被截断成碎片。

解决：所有 bat 文件用 **GBK 编码 + CRLF 换行**，去掉 `chcp 65001` 行。

---

## 8. 数据完整性铁律

1. **没有链接的条目不能进 `movies.json`**（`audit_catalog.py` 会 `fail("missing_link")`）
2. **番号去重要归一化**：去非字母数字、转大写、数字段去前导零
   - `SPSF-079` = `SPSF-79`
   - `200GANA-873` = `GANA-873`（`200/259/300/390` 是发行商前缀不是番号）
3. **带封面、含 link 的元数据只增不减**：合并脚本只追加新番号，已有条目字段一律不动
4. **`added_at` 必须是数字时间戳**（不是日期字符串）
5. **新增条目必须同时满足**：有 `link`、有 `cover`、有 `size`、`linkType = "m3u8"`（或 ed2k/magnet）、`added_at` 为抓取时刻

---

## 9. 排查顺序

```
数据没更新？      → 检查 CSV 是否生成、merge 的 to_add、管线是否重跑
线上没变化？      → 检查是否 git push 成功、是否部署、浏览器是否强刷 Ctrl+F5
图片不显示？      → 检查 cover 字段是不是 /covers/xxx.jpg、covers/ 里文件是否存在、是否提交
页面打不开？      → 直连 Cloudflare 403 属正常，需要开节点；用 curl 看状态码而非浏览器体感
推送失败？        → 408 就分批；rejected 就先 fetch 看远程是否被定时任务推过
脚本语法报错？    → 先检查文件是否为 UTF-8 BOM（PowerShell）或 GBK（bat）
claim 领 0 条？   → 原站已下架，等 liqman CSV 更新
403 Turnstile？   → cf_clearance 过期，115 浏览器刷新后 extract-all
```

---

## 10. 当前状态（2027-01-02）

| 指标 | 数值 |
|------|------|
| `movies.json` 条目 | **19814** |
| 其中 m3u8 资源 | **1812** |
| 站内封面 `covers/` | **1820** 张（70.9MB） |
| 最近一次新增 | 52 条 m3u8（合计 61.12 GB） |
| 部署版本 | 1910 文件 / 157MB |
| 两个仓库同步 | `b23273e` |
| claim 账号池 | 67 个（163 邮箱 24 + qq 邮箱 12 + gmail 若干） |
| claim 剩余候选 | 364 条（原站已下架，等 liqman 更新） |

---

## 11. 待办 / 已知问题

- **28 条旧条目未补 m3u8 源**：hsck 列表页混排了 28 条早就在库的 magnet/ed2k 条目，当前合并逻辑"番号已存在就跳过"，所以没给它们追加 m3u8 资源。可选改法：改为"番号已存在时把 m3u8 追加进该条目的 `resources`"。
- **m3u8 条目元数据覆盖率极低**：1812 条里只有约 10 条有 `date`、7 条有 `actors`。原因：hsck「新版破解」的番号在 javdb / javbus 收录率本来就低，`_no_vid` 高达 7409 条，属数据源限制，加账号无解。
- **claim 候选 364 条原站已下架**：liqman CSV 无链接 code 中，364 个在原站 query 返回空。等 liqman 更新或原站重新收录。
- **`LTX_javdb_2330` 定时任务**每晚 23:30 跑 javdb 补齐，需保持开机且**关闭代理**（日本 IP 会被地域封锁，中国 IP 能进）。

---

## 12. 快速上手

1. 读本文件建立整体认知
2. 跑一次 `.\scripts\update_m3u8.ps1 -SkipCrawl -NoPush` 验证环境
3. 需要发布时读第 4 节（一键脚本）和第 6 节（两个仓库）
4. 遇到报错先查第 7 节"必须知道的坑"
5. claim 相关问题查 `CLAIM_README.md`（同目录）
