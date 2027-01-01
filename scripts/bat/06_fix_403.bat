@echo off
REM ============================================================
REM 06_处理403异常.bat
REM 作用：检测 403 异常文件，自动打开浏览器到原站
REM 触发场景：claim 报 "请先完成人机验证" / "HTTP 403 verify"
REM ============================================================

cd /d "%~dp0..\.."

echo.
echo ============================================================
echo  检测异常账号...
echo ============================================================

set FOUND=0
for %%f in (ltx_claim_local\state\账号异常_*.txt) do (
    if exist "%%f" (
        echo  发现异常文件: %%f
        set FOUND=1
    )
)

if "%FOUND%"=="0" (
    echo  没有检测到异常文件。
    echo  如果 claim 仍报 403，可能是 cf_clearance 过期，按下面步骤手动处理：
    echo    1. 打开 115 浏览器
    echo    2. 访问 https://ltxlib.dpdns.org
    echo    3. 完成 Turnstile 人机验证
    echo    4. 按 F5 刷新页面（让 cf_clearance 更新）
    echo    5. 关闭浏览器
    echo    6. 双击 01_刷新cookie.bat
    echo    7. 再跑 02_跑claim领链接.bat
    pause
    exit /b 0
)

echo.
echo ============================================================
echo  [步骤 1/3] 打开原站页面
echo ============================================================
start https://ltxlib.dpdns.org

echo.
echo ============================================================
echo  [步骤 2/3] 请在浏览器中：
echo    1. 完成 Cloudflare Turnstile 人机验证
echo    2. 按 F5 刷新页面（让 cf_clearance 更新）
echo    3. 看到正常页面后，关闭浏览器
echo ============================================================
pause

echo.
echo ============================================================
echo  [步骤 3/3] 清理旧异常文件 + 刷新 cookie
echo ============================================================

del /q ltx_claim_local\state\账号异常_*.txt 2>nul

python scripts\ltx_claim\profile_manager.py extract-all

echo.
echo ============================================================
echo  [完成] 已清理异常并刷新 cookie
echo  下一步：双击 02_跑claim领链接.bat
echo ============================================================
pause
