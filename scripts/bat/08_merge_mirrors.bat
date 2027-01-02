@echo off
REM ============================================================
REM 08_merge_mirrors.bat
REM 作用：本地一键合并多镜像仓库数据（只增不删，按指纹去重）
REM 流程：liqman CSV -> GitHub 镜像 -> 校正标记 -> 清理演员 -> 重建 catalog
REM ============================================================

cd /d "%~dp0..\.."

echo.
echo ============================================================
echo  本地一键合并镜像数据（只增不删）
echo ============================================================
echo.

REM 检查 Python
where python >nul 2>&1
if errorlevel 1 (
    echo [错误] 未找到 python，请确认 Python 已加入 PATH
    pause
    exit /b 1
)

REM 运行合并脚本
python -u scripts\local_merge_mirrors.py %*
if errorlevel 1 (
    echo.
    echo [错误] 合并脚本异常退出或条目减少
    pause
    exit /b 1
)

echo.
echo ============================================================
echo  合并完成
echo ============================================================

REM 定时任务调用时不 pause
if "%~1"=="--silent" exit /b 0
pause
