@echo off
chcp 65001 >nul
title WenJing - AI Rate Detector
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1"
if errorlevel 1 (
  echo.
  echo Failed to start. Press any key to close.
  pause >nul
)
