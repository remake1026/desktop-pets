@echo off
cd /d "%~dp0.."
node scripts\ui-publish.js check
pause
