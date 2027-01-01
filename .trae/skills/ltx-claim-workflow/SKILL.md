---
name: ltx-claim-workflow
description: LTX 资源目录站批量 claim 链接补全工作流。多 profile 浏览器登录账号、提取 cookie、批量 claim ed2k 链接、落库 movies.json。Use when user asks to claim links, batch login accounts, or run the daily link-filling routine. Do not use for account password management or Cloudflare Pages deployment.
---

# LTX Claim 批量链接补全工作流

## 项目背景

- 仓库：`E:\git\my-ltx-hub`（远端 `iniTATTOO/my-ltx-hub`）
- 站点：`https://ltxlib.dpdns.org`
- 数据源：liqman CSV（`https://raw.githubusercontent.com/liqman/ltx-catalogue/main/data/ltx_catalogue.csv`）
- 目标：为 CSV 中 links 为空的条目，通过 claim API 领取真实 ed2k 链接，写入 `data/movies.json`

## 核心硬约束

- 不绕过验证码、不伪造设备指纹
- 账号凭证 + cookie 全部本地保存（`.gitignore`），绝不入 GitHub
- 每个账号必须用**独立浏览器 profile** 登录，会话永久隔离
- cf_clearance 绑定 UA，Python 脚本必须用 Chrome/125 UA 对齐 115 浏览器

## 每日操作流程

### 第 1 步：提取所有 profile cookie（无需密码）

```powershell
cd E:\git\my-ltx-hub
python scripts/ltx_claim/profile_manager.py extract-all
```

> ⚠️ **用户终端是 PowerShell**（不是 CMD）：
> - `cd` 不要加 `/d` 参数（那是 CMD 语法，PowerShell 的 `Set-Location` 会自动跨盘符）
> - 路径用正斜杠 `/`，不要用反斜杠 `\`（避免被当转义符吃掉）
> - 错误示例：`cd /d E:\git\my-ltx-hub` → PowerShell 报 `Set-Location 找不到接受实际参数 "/d" 的位置形式参数`

这会从 `ltx_profiles/<email>/` 提取每个账号的 cookie，更新 `accounts.json`。

### 第 2 步：跑 claim

```bash
python -m scripts.ltx_claim.cli --accounts accounts.json --batch-size 50
```

自动去重、串行账号轮换、每领一条立即落库。

### 第 3 步：重建 catalog.json + 提交 git 更新 Pages

**必须先重建 catalog.json**，否则 Cloudflare Pages 前端读的还是旧数据：

```bash
python scripts/build_catalog.py
```

然后提交：

```bash
git add data/movies.json data/catalog.json
git commit -m "claim links: +N ed2k links"
git pull origin main --no-rebase -X ours
git push origin main
```

> ⚠️ `git pull --no-rebase -X ours` 是必须的：sync.yml 每日 cron 可能已自动更新过 movies.json，直接 push 会被拒。用 `-X ours` 保留本地刚 claim 的新链接。

Cloudflare Pages 自动重新部署。

## 四档定时自动化节奏（0/6/12/18 UTC+8）

每日按 **0 点 / 6 点 / 12 点 / 18 点** 四档触发，每档完整跑完上面 3 步。设计理由：

- 原站账号额度**每 6 小时部分回补**，四档能最大化利用账号池
- 369 条候选 × 4 档 = 1476 条/天的理论吞吐量（实际受候选队列限制）
- 18 点档跑完后，24 点档又能吃下新一轮额度

### 每档触发时的执行清单

1. **extract-all** — 刷新所有 profile 的 cookie（cf_clearance 可能过期）
2. **claim** — 跑 `cli.py`，自动去重，只领剩余候选
3. **build_catalog.py** — 从 movies.json 重建前端用的 catalog.json
4. **git add + commit + pull --no-rebase -X ours + push** — 推到 main 触发 Pages 部署

### 沙箱注意事项

- `extract-all` 和 `claim` 会写 `accounts.json` / `movies.json`，**被 TRAE 沙箱拦截**，必须由用户在自己终端跑
- `build_catalog.py` / `git commit` / `git push` 可以由 agent 代跑（只读 movies.json + 写 catalog.json）
- 如果用户只说"跑 claim"但没说哪一档，默认按当前时间最近的一档处理

## 新账号首次登录

```powershell
# 启动独立浏览器窗口（自动杀旧进程）
python scripts/ltx_claim/profile_manager.py login <email>

# 弹出窗口 → 手动登录 ltxlib.dpdns.org → 关闭窗口
# 然后提取 cookie
python scripts/ltx_claim/profile_manager.py extract <email>
```

## 关键文件

| 文件 | 职责 |
|------|------|
| `scripts/ltx_claim/profile_manager.py` | 多 profile 管理：login / extract / extract-all / list |
| `scripts/ltx_claim/cli.py` | claim 入口 |
| `scripts/ltx_claim/resolver.py` | 候选筛选 + query + claim |
| `scripts/ltx_claim/store.py` | 去重集合 + 断点续传 + 报告生成 |
| `scripts/ltx_claim/account_pool.py` | 账号轮换 + cookie 合并 |
| `scripts/ltx_claim/transport.py` | HTTP 传输层（UA=Chrome/125） |
| `accounts.json` | 账号凭证 + cookie（.gitignore） |
| `ltx_claim_local/links/*.csv` | 每账号领取记录 |
| `ltx_claim_local/state/report_*.txt` | 每日报告 |

## 常见问题

- **403 verify**：cf_clearance 过期，在浏览器刷新页面后重新 extract-all
- **Profile 空**：浏览器进程被合并，确保 login 前所有 115Chrome 已关闭（脚本自动杀）
- **auth=False**：cookie 未生效，重新在独立窗口登录该账号
- **额度用尽**：等次日 0 点重置，直接重跑 claim

## 性能参考

- 单账号 120 额度 ≈ 25-30 秒
- 62 账号 × 120 = 7440 额度 ≈ 25-30 分钟
- 每账号领取 80-110 条（受候选队列限制）
