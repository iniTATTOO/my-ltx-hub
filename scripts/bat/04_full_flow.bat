@echo off
REM ============================================================
REM 04_一键全流程.bat
REM 作用：cookie 刷新 + claim 领取 + catalog 重建 + git 推送
REM 触发场景：每日 0/6/12/18 定时任务（schtasks 调这个）
REM 也可以手动双击跑完整流程
REM ============================================================

cd /d "%~dp0..\.."

echo.
echo ============================================================
echo  [步骤 1/4] 刷新 cookie
echo ============================================================
python scripts\ltx_claim\profile_manager.py extract-all
if errorlevel 1 (
    echo [警告] cookie 刷新失败，继续用旧 cookie 尝试
)

echo.
echo ============================================================
echo  [步骤 2/4] 跑 claim
echo ============================================================
python -u -m scripts.ltx_claim.cli --accounts accounts.json --batch-size 50
if errorlevel 1 (
    echo [错误] claim 异常，终止流程
    pause
    exit /b 1
)

echo.
echo ============================================================
echo  [步骤 3/4] 重建 catalog.json
echo ============================================================
python scripts\build_catalog.py

echo.
echo ============================================================
echo  [步骤 4/4] git 同步
echo ============================================================
git add data/movies.json data/catalog.json
git commit -m "auto claim batch"
git pull origin main --no-rebase -X ours
git push origin main

echo.
echo ============================================================
echo  [完成] 全流程跑完
echo  访问 https://initattoo-ltx.pages.dev/ 看效果
echo ============================================================

REM 定时任务调用时不要 pause（避免阻塞）
if "%~1"=="--silent" exit /b 0
pause
