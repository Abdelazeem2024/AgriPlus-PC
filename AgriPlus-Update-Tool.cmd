@echo off
setlocal
powershell.exe -NoLogo -NoProfile -STA -ExecutionPolicy RemoteSigned -File "%~dp0scripts\windows\update-tool.ps1" -Project "%~dp0."
if errorlevel 1 pause
