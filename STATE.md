# STATE.md — 英語認證大挑戰

- **Last Updated**: 2026-12-20
- **Stage**: `done_verified` (靜態自動化驗證通過；待老師部署 Google Apps Script 後實機跨裝置回歸確認)
- **Design Spec**: [DESIGN.md](./DESIGN.md) (`02` Precision Bento × `03` Warm Editorial / `L3`)

## 已完成與驗證項目
| 工作軌道 | 責任角色 | 狀態 | 摘要 |
|---|---|---|---|
| 程式碼與邊界審查 | 品質與安全審查官 | `done_verified` | 修正 8 項功能與 UX 問題（0–0 範圍防護、快速題數同步、填空防劇透、拼字提示跳過非字母、Stage 不污染榮譽榜、禁用輸入框 Enter 修復、空狀態引導、移除原生彈窗） |
| 設計系統美化 | UI 設計架構師 | `done_verified` | 完成 `DESIGN.md`、`index.html`、`styles.css` 溫潤紙感＋深翠松綠主色＋單色 SVG 圖示重構 |
| 三大 GitHub 靈感強化 | 核心實作工程師 | `done_verified` | 智慧間隔重複（SRS）、打字肌肉記憶連打、連句語塊重組 |
| 學生登入與教師後台 | 核心實作工程師 | `done_verified` | 依年級／班級／座號／姓名登入、自動對應年級、獨立 SRS 與學習歷程、教師班級後台 KPI／明細／常錯單字、匯出 CSV（UTF-8 BOM）與 JSON 備份／匯入合併 |
| 跨裝置雲端同步 | 核心實作工程師 | `done_verified` | 新增 `cloud-sync/Code.gs` 與 `cloud-sync/SETUP.md`（Google Sheets 免費後端）、教師後台雲端連線設定列、立即同步／30 秒自動更新、學生專用 `?sync=` 連結一鍵複製、離線自動降級本機快取 |
| 靜態 QA 驗證 | QA 驗證總監 | `done_verified` | 129 個 DOM ID、前後端所有雲端同步 Hook、JS 697 / CSS 351 / Code.gs 57 括號平衡、`cloud-sync/SETUP.md` 存在 — **TOTAL ERRORS: 0** |

## 下一步（老師部署動作）
1. 依 [`cloud-sync/SETUP.md`](./cloud-sync/SETUP.md) 將 `cloud-sync/Code.gs` 部署至 Google 試算表的 Apps Script Web App（執行身分：`我`、誰可以存取：`所有人`）。
2. 將更新後的檔案上傳至 GitHub Pages。
3. 在「教師後台」貼上 `/exec` 網址測試連線，並按「複製學生專用連結」分享給全班（或將網址填入 `app.js` 的 `DEFAULT_CLOUD_SYNC_URL`）。
