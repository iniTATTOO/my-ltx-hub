@echo off
REM ============================================================
REM 03_同步并推送.bat
REM 作用：重建 catalog.json + git add/commit/pull -X ours/push
REM 触发场景：claim 跑完后立即跑，把新链接同步到 Pages
REM ============================================================

cd /d "%~dp0..\.."

echo.
echo ============================================================
echo  [1/4] 重建 catalog.json
echo ============================================================
python scripts\build_catalog.py
if errorlevel 1 (
    echo [错误] build_catalog.py 失败
    pause
    exit /b 1
)

echo.
echo ============================================================
echo  [2/4] git add + commit
echo ============================================================
git add data/movies.json data/catalog.json
git commit -m "claim links batch"
if errorlevel 1 (
    echo [提示] 没有可提交的变更（可能本次没领到新链接）
)

echo.
echo ============================================================
echo  [3/4] git pull（处理 sync.yml 自动更新的冲突）
echo ============================================================
git pull origin main --no-rebase -X ours
if errorlevel 1 (
    echo [错误] pull 失败，请手动处理冲突
    pause
    exit /b 1
)

echo.
echo ============================================================
echo  [4/4] git push
echo ============================================================
git push origin main
if errorlevel 1 (
    echo [错误] push 失败，请检查网络或凭证
    pause
    exit /b 1
)

echo.
echo ============================================================
echo  [完成] 已推送到 main，Cloudflare Pages 自动部署中
echo  预计 1~2 分钟后访问 https://initattoo-ltx.pages.dev/ 生效
echo ============================================================
pause
