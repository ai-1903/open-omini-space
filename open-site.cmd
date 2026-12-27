@echo off
rem 打开本机的 icerya-space 站点。
rem
rem 桌面与开始菜单的快捷方式指向这里。做成一个 .cmd 而不是直接写网址，是因为端口
rem 由安装时决定（放在 .env 的 APP_PORT 里），写死一个网址会在换端口之后指向空气。

setlocal

set "INSTALL_DIR=%~dp0"
set "PORT="

if exist "%INSTALL_DIR%.env" (
    for /f "usebackq tokens=1,* delims==" %%a in ("%INSTALL_DIR%.env") do (
        if /i "%%a"=="APP_PORT" set "PORT=%%b"
    )
)

if "%PORT%"=="" set "PORT=5500"

start "" "http://127.0.0.1:%PORT%/"

endlocal
