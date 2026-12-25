@echo off
setlocal
set "DEMO_ROOT=%~dp0"
set "ELECTRON_RUN_AS_NODE="
if not exist "%DEMO_ROOT%源码\node_modules\electron\dist\electron.exe" (
  echo Demo runtime is missing. Run npm ci in the source folder first.
  pause
  exit /b 1
)
start "" "%DEMO_ROOT%源码\node_modules\electron\dist\electron.exe" "%DEMO_ROOT%源码" --demo
