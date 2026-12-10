@echo off
chcp 65001 >nul
cd /d "%~dp0"
title GTA-SWARM Server
node -v >nul 2>&1
if errorlevel 1 (
  echo.
  echo [錯誤] 找不到 Node.js，請先安裝 Node.js 18 或更新版本：
  echo        https://nodejs.org/
  echo 安裝完成後請重新執行本檔案。
  echo.
  pause
  exit /b 1
)
echo 正在啟動 GTA-SWARM 多人伺服器...
echo 請把下方顯示的「LAN」網址給同一個 Wi-Fi 的朋友。
echo.
node server.js
if errorlevel 1 (
  echo.
  echo [錯誤] 伺服器已停止或啟動失敗。若顯示連接埠被占用，請關閉其他程式，或先執行 set PORT=8081 再重試。
  echo.
  pause
  exit /b 1
)
pause
