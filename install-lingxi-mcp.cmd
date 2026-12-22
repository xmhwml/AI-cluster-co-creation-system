@echo off
setlocal
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; irm https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/install-lingxi-mcp.ps1 -OutFile install-lingxi-mcp.ps1; .\install-lingxi-mcp.ps1"
echo.
pause
