@echo off
REM ============================================================
REM 05_登录新账号.bat
REM 作用：弹独立 115 浏览器窗口，手动登录新账号
REM 用法：双击后输入邮箱，例如  newuser@gmail.com
REM ============================================================

cd /d "%~dp0..\.."

set /p EMAIL=请输入要登录的邮箱（例如 xxx@gmail.com）：
if "%EMAIL%"=="" (
    echo [错误] 邮箱不能为空
    pause
    exit /b 1
)

echo.
echo ============================================================
echo  正在启动独立浏览器窗口...
echo  步骤：
echo    1. 浏览器弹出后，手动访问 https://ltxlib.dpdns.org
echo    2. 用 %EMAIL% 登录
echo    3. 登录成功后，关闭浏览器窗口
echo    4. 回到本窗口按任意键，自动提取 cookie
echo ============================================================
echo.

python scripts\ltx_claim\profile_manager.py login %EMAIL%
if errorlevel 1 (
    echo [错误] 启动浏览器失败
    pause
    exit /b 1
)

pause

echo.
echo ============================================================
echo  开始提取 cookie...
echo ============================================================
python scripts\ltx_claim\profile_manager.py extract %EMAIL%
if errorlevel 1 (
    echo [错误] 提取 cookie 失败，请确认浏览器已关闭
    pause
    exit /b 1
)

echo.
echo ============================================================
echo  [完成] 账号 %EMAIL% 已就绪，可以参与 claim
echo ============================================================
pause
