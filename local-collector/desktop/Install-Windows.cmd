@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
set "cpu=%PROCESSOR_ARCHITECTURE%"
if defined PROCESSOR_ARCHITEW6432 set "cpu=%PROCESSOR_ARCHITEW6432%"
set "arch="
if /i "%cpu%"=="AMD64" set "arch=x64"
if /i "%cpu%"=="ARM64" set "arch=arm64"
if not defined arch (
  echo 需要 64 位 Windows（x64 或 ARM64）。
  pause
  exit /b 1
)
echo 安装选品工作台：本机服务仅允许本工作台的正式版和开发预览申请配对。
"runtime\%arch%\node.exe" install.mjs
if errorlevel 1 (
  pause
  exit /b 1
)
popd
