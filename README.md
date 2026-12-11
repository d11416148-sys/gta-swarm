# GTA-SWARM

GTA 風格的 Three.js 網頁遊戲（學校作業）。純 `<script>` 載入，沒有外部素材，全部程序化生成，可直接用 `file://` 開啟。

線上版：https://d11416148-sys.github.io/gta-swarm/

## 怎麼跑
- 需要 Node.js。在專案資料夾執行 `node server.js`（或雙擊 `START-SERVER.bat`），開 http://localhost:8080 。可用 `PORT=8123 node server.js` 換埠。
- 打包單檔：`node build.js` 會產生 `GTA-SWARM-single.html`。
- 測試：`node tests/net_test.js`、`net_client_test.js`、`room_relay_test.js`、`world_sanity.js`、`world_build_stub.js`。改完先 `node --check js/*.js` 再跑測試。

## 檔案分工
| 檔案 | 內容 |
|---|---|
| `js/world.js` | 地圖、建築、店內（interiors）、機場 |
| `js/player.js` | 玩家、武器（`wdef()`）、掩體、附件、換裝 |
| `js/vehicle.js` | 載具（`SPECS`）、直升機、飛機 |
| `js/story.js` | 劇情任務（`MISSIONS`）、自由活動、銀行搶劫、商店 |
| `js/ai.js` | NPC、警察、通緝、交通 |
| `js/ui.js` | HUD、手機 App、槍店、武器輪盤 |
| `js/audio.js` | 音效 |
| `js/net.js`、`js/room.js` | 多人連線（PeerJS 房間） |
| `js/cutscene.js` | 過場動畫 |
| `js/main.js` | 主迴圈，串起各模組 |

先讀 `ARCHITECTURE.md`（模組介面與各版 ADDENDUM），再讀 `SWARM_LOG.md`（每版改了什麼、已知限制）。

## 開發規則
- 每個 js 檔是一個 IIFE，註冊 `Game.modules.<name> = {init, update}` 與 `Game.<name>` API。更新順序在 `main.js`：cutscene, world, vehicle, player, ai, story, net, ui, audio。
- 不要重新指派 `Game.state`；跨模組用 `Game.on / Game.emit` 事件。
- 一次只改自己負責的檔案；多人協定（`net.js`）改動要同步更新 `tests/` 並全過。
- 存檔欄位只能新增，不能破壞舊存檔（缺值視為未設定）。
- 介面文字使用繁體中文。Three.js 是 r128（`lib/three.min.js`），全域 `THREE`。
- 效能：近距離 20 輛混合載具的繪製呼叫要維持 ≤ 300。

## 給 Claude Code 的提示詞（複製貼上）
```
請接手 GTA-SWARM 專案（資料夾就是目前的 repo）。全程用繁體中文簡短回答。
先讀 README.md、ARCHITECTURE.md、SWARM_LOG.md 最後兩個版本段落。
先做不動檔案的檢查：node --check js/*.js、跑 tests/ 內全部測試，回報結果。
我想新增／修改的功能是：【在這裡寫你要的功能】
規則：
1. 先說明你打算改哪些檔案與做法，等我說好再動手。
2. 只改和功能直接相關的檔案，改前先重讀檔案；不要大改架構。
3. 存檔欄位只新增、不破壞舊存檔；多人協定若有改動要同步更新並通過 tests/。
4. 改完執行 node --check js/*.js 與全部 tests；用 node server.js 開本機伺服器實際測試（瀏覽器背景時 rAF 會被節流，可手動依序呼叫 Game.modules[m].update(dt) 後 renderer.render），確認 console 無錯誤。
5. 在 SWARM_LOG.md 最後新增一小段記錄改了什麼與已知限制。
6. 不要自己 git push 或發 PR，除非我明確要求。
```
