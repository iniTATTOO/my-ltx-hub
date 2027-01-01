@echo off
REM ============================================================
REM 01_刷新cookie.bat
REM 作用：从所有浏览器 profile 提取最新 cookie，更新 accounts.json
REM 触发场景：报 403 Turnstile / cf_clearance 过期 / 每日定时跑 claim 前
REM ============================================================

cd /d "%~dp0..\.."

echo.
echo ============================================================
echo  [1/2] 刷新所有 profile cookie
echo ============================================================
echo.

python scripts\ltx_claim\profile_manager.py extract-all
if errorlevel 1 (
    echo.
    echo [错误] 提取 cookie 失败，请检查浏览器是否已关闭
    pause
    exit /b 1
)

echo.
echo ============================================================
echo  [完成] cookie 已刷新到 accounts.json
echo ============================================================
echo  下一步：双击 02_跑claim领链接.bat
echo ============================================================
pause
