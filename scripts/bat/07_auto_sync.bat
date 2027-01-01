@echo off
REM ============================================================
REM 07_本地自动同步.bat
REM 作用：检测 movies.json/catalog.json 更新，自动拉取合并并推送
REM 触发场景：手动双击 / 定时任务调用
REM ============================================================

cd /d "%~dp0..\.."

echo.
echo ============================================================
echo  本地自动同步 movies.json / catalog.json
echo ============================================================
echo.

REM 检查 Python
where python >nul 2>&1
if errorlevel 1 (
    echo [错误] 未找到 python，请确认 Python 已加入 PATH
    pause
    exit /b 1
)

REM 检查脚本是否存在
if not exist "scripts\local_sync.py" (
    echo [错误] 未找到 scripts\local_sync.py
    pause
    exit /b 1
)

REM 运行同步脚本
python -u scripts\local_sync.py %*
if errorlevel 1 (
    echo.
    echo [错误] 同步脚本异常退出
    pause
    exit /b 1
)

echo.
echo ============================================================
echo  同步完成
echo ============================================================

REM 定时任务调用时不 pause
if "%~1"=="--silent" exit /b 0
pause
