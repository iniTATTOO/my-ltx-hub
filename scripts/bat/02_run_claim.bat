@echo off
REM ============================================================
REM 02_run_claim.bat
REM 作用：先合并镜像（让 claim 排除已有 link 的 code），再跑 claim 领 ed2k
REM 触发场景：每日 0/6/12/18 定时 / 手动想多领一些链接
REM ============================================================

cd /d "%~dp0..\.."

echo.
echo ============================================================
echo  [1/3] 合并 GitHub 镜像（先跑这步，让 claim 排除已有 link）
echo ============================================================
echo.

python -u scripts\local_merge_mirrors.py
if errorlevel 1 (
    echo.
    echo [警告] 镜像合并有异常，继续跑 claim
)

echo.
echo ============================================================
echo  [2/3] 启动 claim 批量领取（候选已排除镜像 link）
echo ============================================================
echo.

python -u -m scripts.ltx_claim.cli --accounts accounts.json --batch-size 50
if errorlevel 1 (
    echo.
    echo [错误] claim 异常退出
    pause
    exit /b 1
)

echo.
echo ============================================================
echo  [3/3] claim 跑完，下一步重建 catalog + 推送
echo ============================================================
echo  下一步：双击 03_sync_push.bat
echo ============================================================
pause
