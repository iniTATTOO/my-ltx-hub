<#
.SYNOPSIS
    一键更新 m3u8（HLS）直链资源，并同步到两个 GitHub 仓库。

.DESCRIPTION
    完整流程：
      1. 临时禁用 Windows 定时任务「LTX_本地自动同步」，避免它同时写 movies.json 造成文件锁冲突
      2. 跑 hsck 爬虫抓取「新版破解」新条目（与 movies.json 按番号归一化去重，
         连续 3 页无新候选自动停，日常增量一般十几秒）
      3. 用 fill_size.py 解析 m3u8 大小（#EXTINF 时长 × 分片码率估算）
      4. 用 localize_m3u8_covers.py 把封面下载到站内 covers/（走 curl，图床与 Python OpenSSL 不兼容）
      5. 用 merge_hsck_m3u8.py 合并进 data/movies.json（只增不减，已有条目一律不动）
      6. 重跑数据管线：normalize_link_flags → normalize_resources → gen_chunks →
         gen_code_index → gen_rss → build_catalog
      7. 恢复定时任务
      8. 分批推送到 origin（initattoo-ltx 私人备份）和 legacy（my-ltx-hub 公共仓）
         单次包体过大会被 GitHub 以 HTTP 408 拒绝，所以按 covers / 数据 / 代码分组推送
      9. （可选）重建部署目录并部署到 Cloudflare Pages，需要先开代理节点，直连 403

.PARAMETER SkipCrawl
    不跑爬虫，直接用已有 CSV（配合 -Csv 指定文件，或自动取 output 下最新的 hsck_qp_new_*.csv）

.PARAMETER Push
    采集完成后推送到两个仓库（默认不推送，采集阶段只写本地数据）

.PARAMETER Deploy
    推送完成后顺带部署到 Cloudflare Pages（需已开代理节点并用 wrangler login 登录过）

.PARAMETER Csv
    指定要合并的 CSV 完整路径

.EXAMPLE
    .\scripts\update_m3u8.ps1
    采集流程：抓取 → 补 size → 下载封面 → 合并 → 重跑管线（不推送）

.EXAMPLE
    .\scripts\update_m3u8.ps1 -SkipCrawl -Csv "E:\git\hsck\output\hsck_qp_new_0102113242.csv"
    用指定 CSV 更新本地数据，不推送

.EXAMPLE
    .\scripts\update_m3u8.ps1 -Push
    采集完成后推送到 origin 与 legacy
#>
param(
    [switch]$SkipCrawl,
    [switch]$Push,
    [switch]$Deploy,
    [string]$Csv = ""
)

$ErrorActionPreference = "Continue"
$Hub = "E:\git\my-ltx-hub"
$Hsck = "E:\git\hsck"
$TaskName = "LTX_本地自动同步"
$DeployDir = "D:\Documents\Trae-CN\temp_20270101_01\_deploy"

function Log([string]$msg) {
    Write-Host ("[{0}] {1}" -f (Get-Date -Format "HH:mm:ss"), $msg)
}

function Add-PathsFromList([string[]]$items) {
    # git add 的参数长度有上限（Windows 约 8191 字符），文件多时改走 pathspec 文件
    if (-not $items -or $items.Count -eq 0) { return }
    $tmp = [System.IO.Path]::GetTempFileName()
    [System.IO.File]::WriteAllLines($tmp, $items)
    git -C $Hub add --pathspec-from-file="$tmp" 2>&1 | Out-Null
    Remove-Item $tmp -Force -ErrorAction SilentlyContinue
}

function Push-Remote([string]$remote) {
    for ($i = 1; $i -le 3; $i++) {
        git -C $Hub push $remote HEAD 2>&1 | Out-Null
        if ($LASTEXITCODE -eq 0) { return $true }
        Log ("  推送 {0} 第 {1} 次失败，10 秒后重试" -f $remote, $i)
        Start-Sleep -Seconds 10
    }
    return $false
}

function Commit-And-Push([string]$msg) {
    $staged = (git -C $Hub diff --cached --name-only | Measure-Object).Count
    if ($staged -eq 0) { Log "  本组无改动，跳过"; return }
    git -C $Hub commit -m $msg 2>&1 | Out-Null
    Log ("  提交 {0}（{1} 个文件）" -f $msg, $staged)
    if (-not $Push) { return }
    foreach ($r in @("origin", "legacy")) {
        if (Push-Remote $r) { Log "  → $r 推送成功" } else { Log "  !! $r 推送失败（本地提交已保留，可稍后手动 git push）" }
    }
}

# ---------------------------------------------------------------- 0. 前置检查
if (-not (Test-Path $Hub)) { Log "找不到仓库目录 $Hub"; exit 1 }
Log "仓库: $Hub"
$branch = (git -C $Hub rev-parse --abbrev-ref HEAD).Trim()
Log "分支: $branch"

# ---------------------------------------------------------------- 1. 禁用定时任务
$taskWasEnabled = $false
$q = schtasks /Query /TN $TaskName /FO LIST 2>&1 | Out-String
if ($q -match "Ready|Running|就绪|正在运行") {
    $taskWasEnabled = $true
    schtasks /Change /TN $TaskName /DISABLE 2>&1 | Out-Null
    Log "已禁用定时任务「$TaskName」"
} else {
    Log "定时任务「$TaskName」当前不是启用状态，跳过"
}

try {
    # ------------------------------------------------------------ 2. 爬虫
    $csvPath = $Csv
    if (-not $SkipCrawl) {
        Log "== 1/6 抓取 hsck 新增条目 =="
        Push-Location $Hsck
        python -u spider.py 2>&1 | ForEach-Object { if ($_ -match "本页|进度|完成|落库|连续") { Log "  $_" } }
        Pop-Location
    } else {
        Log "== 1/6 跳过爬虫 =="
    }

    if (-not $csvPath) {
        $latest = Get-ChildItem (Join-Path $Hsck "output") -Filter "hsck_qp_new_*.csv" -ErrorAction SilentlyContinue |
                  Sort-Object LastWriteTime -Descending | Select-Object -First 1
        if (-not $latest) { Log "找不到任何 hsck_qp_new_*.csv，无法继续"; exit 1 }
        $csvPath = $latest.FullName
    }
    if (-not (Test-Path $csvPath)) { Log "CSV 不存在: $csvPath"; exit 1 }
    $rows = (Get-Content $csvPath | Measure-Object).Count - 1
    Log "使用 CSV: $csvPath（$rows 条数据）"
    if ($rows -le 0) { Log "CSV 没有数据行，结束"; exit 0 }

    # ------------------------------------------------------------ 3. 补 size
    Log "== 2/6 解析 m3u8 大小 =="
    Push-Location $Hsck
    python -u fill_size.py "$csvPath" 2>&1 | ForEach-Object { if ($_ -match "完成|进度|范围|失败") { Log "  $_" } }
    Pop-Location

    # ------------------------------------------------------------ 4. 下载封面
    Log "== 3/6 下载封面到 covers/ =="
    Push-Location $Hub
    python scripts\localize_m3u8_covers.py --csv "$csvPath" --workers 4 2>&1 |
        ForEach-Object { if ($_ -match "待处理|完成|FAIL") { Log "  $_" } }
    Pop-Location

    # ------------------------------------------------------------ 5. 合并
    Log "== 4/6 合并进 movies.json =="
    Push-Location $Hub
    python scripts\merge_hsck_m3u8.py --csv "$csvPath" 2>&1 |
        ForEach-Object { if ($_ -match "csv_rows|to_add|with_m3u8_link|with_size|total_size_gb|items_before|items_after|写入") { Log "  $_" } }
    Pop-Location

    # ------------------------------------------------------------ 6. 数据管线
    Log "== 5/6 重跑数据管线 =="
    Push-Location $Hub
    foreach ($s in @("normalize_link_flags", "normalize_resources", "gen_chunks", "gen_code_index", "gen_rss", "build_catalog")) {
        Log "  → scripts\$s.py"
        python "scripts\$s.py" 2>&1 | Select-Object -Last 1 | ForEach-Object { Log "    $_" }
        if ($LASTEXITCODE -ne 0) { Log "    !! $s 失败，后续步骤可能不一致" }
    }
    Pop-Location
}
finally {
    # ------------------------------------------------------------ 7. 恢复定时任务
    if ($taskWasEnabled) {
        schtasks /Change /TN $TaskName /ENABLE 2>&1 | Out-Null
        Log "已恢复定时任务「$TaskName」"
    }
}

# ---------------------------------------------------------------- 8. 推送
if ($Push) {
    Log "== 6/6 推送到 origin 与 legacy =="

    # 1) 代码与脚本（体积小，先推，保证逻辑先落地）
    Push-Location $Hub
    git add -A -- "scripts" "functions" "ssr" "ltx-hls-badge.js" "README.md" 2>&1 | Out-Null
    Commit-And-Push "feat(m3u8): 更新采集与封面本地化脚本"

    # 2) covers 分批（每批 600 张，避免单次包体过大触发 408）
    $covers = Get-ChildItem (Join-Path $Hub "covers") -Filter *.jpg -ErrorAction SilentlyContinue | Sort-Object Name
    if ($covers -and $covers.Count -gt 0) {
        # 一次性拿到已跟踪列表，避免对 1800 多个文件逐个调用 git 造成长时间等待
        $tracked = @{}
        git -C $Hub ls-files -- "covers" 2>$null | ForEach-Object { $tracked[$_.Trim()] = 1 }
        $untracked = @($covers | Where-Object { -not $tracked.ContainsKey("covers/" + $_.Name) })
        if ($untracked.Count -gt 0) {
            $batch = 600
            $total = [Math]::Ceiling($untracked.Count / $batch)
            for ($b = 0; $b -lt $total; $b++) {
                $slice = $untracked | Select-Object -Skip ($b * $batch) -First $batch |
                         ForEach-Object { "covers/" + $_.Name }
                Add-PathsFromList ([string[]]$slice)
                Commit-And-Push ("assets: m3u8 封面 {0}/{1}" -f ($b + 1), $total)
            }
        } else {
            Log "  covers 无新增文件"
        }
    }

    # 3) 大体积数据文件单独推
    Push-Location $Hub
    git add -A -- "data/movies.json" "data/javdb-gap-cache.json" 2>&1 | Out-Null
    Commit-And-Push "data: movies.json 合并新增 m3u8 条目"

    git add -A -- "data/catalog.json" "data/chunks" "data/movies-manifest.json" "data/code-index.json" "rss.xml" 2>&1 | Out-Null
    Commit-And-Push "data: 重建 catalog / chunks / code-index / rss"

    # 4) 兜底：其余零散改动
    git add -A 2>&1 | Out-Null
    Commit-And-Push "chore: 同步其余数据快照"
    Pop-Location
}

# ---------------------------------------------------------------- 9. 部署
if ($Deploy) {
    Log "== 附加：部署 Cloudflare Pages =="
    if (-not (Test-Path (Join-Path $Hub "node_modules\wrangler\bin\wrangler.js"))) {
        Log "!! 找不到 wrangler，跳过部署"
    } else {
        if (-not (Test-Path $DeployDir)) { New-Item -ItemType Directory -Path $DeployDir | Out-Null }
        Log "  重建部署目录 $DeployDir"
        robocopy $Hub $DeployDir /E /XD .git node_modules ltx_profiles scripts ltx_claim_local .github /XF accounts.json accounts.json.bak .dev.vars *.pyc /NFL /NDL /NJH /NJS /NP | Out-Null
        $env:PATH = "C:\Program Files\nodejs;$env:PATH"
        & "C:\Program Files\nodejs\node.exe" (Join-Path $Hub "node_modules\wrangler\bin\wrangler.js") `
            pages deploy $DeployDir --project-name=initattoo-ltx --branch=main --commit-dirty=true 2>&1 |
            Select-Object -Last 6 | ForEach-Object { Log "  $_" }
    }
}

Log "全部完成。"
