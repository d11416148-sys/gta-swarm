# GTA-SWARM 多人連線說明

## 一、在一台電腦上啟動伺服器
1. 安裝 Node.js 18 以上（https://nodejs.org/），不需要 npm install。
2. 雙擊 `START-SERVER.bat`（或在資料夾內執行 `node server.js`）。
3. 視窗會顯示網址，例如：
   - `http://localhost:8080`（本機）
   - `http://192.168.1.23:8080`（區域網路，給朋友用）
4. 可用環境變數調整：`PORT`（預設 8080）、`MAX_PLAYERS`（預設 8，上限由你決定）。

## 二、其他人如何加入
- 同一個 Wi-Fi 或同一個手機熱點下，朋友用瀏覽器開啟你的 LAN 網址（如 `http://192.168.1.23:8080`）。
- 在主選單選「多人遊戲」，輸入名字，伺服器位址預設即可，按連線。
- 單機版仍可開 `http://主機IP:8080/single`，或直接開 `GTA-SWARM-single.html`。
- 檢查伺服器狀態：`http://主機IP:8080/health`。

## 三、Windows 防火牆
第一次執行 Node.js 時請在彈出視窗勾選「私人網路」並允許。若沒跳出視窗，朋友又連不上：
控制台 > Windows Defender 防火牆 > 允許應用程式 > 勾選 Node.js JavaScript Runtime（私人）。

## 四、同步 / 不同步
- 會同步：玩家角色與動作、玩家駕駛的車/船/機車、槍聲與槍擊、命中與擊殺、聊天、計分板、時間（日夜）與下雨。
- 不會同步：路人、交通車輛、警察與通緝、任務進度、金錢（各人在自己的電腦上各自模擬）。

## 五、免費雲端部署（選用，例如 Render）
1. 把專案放到 GitHub。
2. Render 建立 Web Service，Runtime 選 Node，Build Command 留空，Start Command：`node server.js`。
3. Render 會自動提供 `PORT`，伺服器已讀取。完成後用 `https://你的服務.onrender.com` 開啟，遊戲會自動改用 `wss://`。
4. 免費方案閒置會休眠，第一次連線需等待數十秒。

## 六、疑難排解
- 朋友連不上：確認同一個 Wi-Fi、用 LAN 網址（不是 localhost）、檢查防火牆；部分公共 Wi-Fi 會隔離裝置，可改用手機熱點。
- 「連接埠被占用」：換埠，例如 `set PORT=8081` 後再執行。
- 顯示「server full」：已達人數上限，調高 `MAX_PLAYERS` 或請人離開。
- 20 秒沒有任何訊息會被伺服器踢出；網路不穩時請重新連線。
- 名字重複時會自動加數字；名字空白會被拒絕。
