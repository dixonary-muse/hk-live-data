# 全港即時生活儀表板數據 / Hong Kong Live Dashboard Data

呢個 repo 唔係 app，係[全港即時生活儀表板](https://dixonary-muse.github.io/hk-live-dashboard/)嘅數據鏡像。儀表板 40 個開放數據來源入面，有 22 個官方主機唔容許瀏覽器跨站擷取（CORS），DATA.GOV.HK 歷史檔案路線喺真瀏覽器亦失敗（2027-01-01 實測），所以呢度用 GitHub Actions 喺伺服器端擷取同一批官方檔案，存入 `data/`，儀表板同源讀取並喺卡底標明「經 GitHub 快照取得（時間），唔係即時」。數據同儀表板 code 分開兩個 repo，每日約 96 個 snapshot commit 就唔會塞爆儀表板 repo 嘅歷史。

This repository is not an app — it is the data mirror for the [Hong Kong Live Life Dashboard](https://dixonary-muse.github.io/hk-live-dashboard/). Of the dashboard's 40 open-data sources, 22 official hosts do not allow browser cross-origin fetching (CORS), and the DATA.GOV.HK Historical Archive route also fails from real browsers (verified 2027-01-01), so GitHub Actions fetches the same official files server-side into `data/` here; the dashboard reads them same-origin and labels each card "via GitHub snapshot (time), not real-time". Keeping data in its own repo keeps the ~96 snapshot commits a day out of the dashboard code repo's history.

## 點運作 / How it works

- `tools/snapshot.mjs` 擷取 54 個官方檔案（慢來源按其更新頻率分層，唔使每 15 分鐘重抓），原樣存入 `data/<key>`（SmartPLAY 節目同 C&SD 統計有裁剪，見 script 註解），並寫 `data/manifest.json` 記錄每檔嘅擷取時間、狀態同大小。擷取失敗會保留上一份檔案並標記 stale/error，唔會扮有數據。
- `.github/workflows/snapshot.yml` 係自續命 loop：一個 job 每 15 分鐘抓一次、行約 5.5 小時後自動開下一個，另有每兩小時 watchdog 排程做後備（GitHub cron 排程只係 best-effort，2027-01-01 實測大部分 15 分鐘時段被跳過，所以唔靠佢）。
- 儀表板讀 `https://dixonary-muse.github.io/hk-live-data/data/manifest.json` 同 `data/<key>`；快照攞唔到先試 DATA.GOV.HK 歷史檔案同直連官方主機。

- `tools/snapshot.mjs` fetches 54 official files (slow sources tiered by cadence instead of refetching every 15 minutes), stores them byte-for-byte as `data/<key>` (SmartPLAY programmes and C&SD statistics are trimmed — see the script comments), and writes `data/manifest.json` with each file's fetched time, status and size. A failed fetch keeps the previous file and marks it stale/error; figures are never faked.
- `.github/workflows/snapshot.yml` is a self-sustaining loop: one job snapshots every 15 minutes for ~5.5 hours, then re-dispatches itself, with a 2-hourly watchdog schedule as backup (GitHub cron scheduling is best-effort only — most 15-minute slots were skipped in testing on 2027-01-01 — so it is not relied on).
- The dashboard reads `https://dixonary-muse.github.io/hk-live-data/data/manifest.json` and `data/<key>`; the DATA.GOV.HK Historical Archive and a direct fetch remain fallbacks.

## 數據來源 / Data sources

全部係 DATA.GOV.HK／政府部門開放數據（天文台、環保署、入境處、運輸署、水務署、食環署、康文署、政府新聞處、公務員事務局、差餉物業估價處、政府統計處、衞生防護中心、海事處、消費者委員會等），版權屬原發布部門。呢度只係原樣鏡像，方便瀏覽器同源讀取；快照時間以 `data/manifest.json` 為準，唔係即時數據。

All files are DATA.GOV.HK / government department open data (HKO, EPD, Immigration, Transport, Water Supplies, FEHD, LCSD, Information Services, Civil Service Bureau, Rating and Valuation, Census and Statistics, CHP, Marine Department, Consumer Council, etc.), copyright of the publishing departments. This repo is a byte-for-byte mirror so the browser can read them same-origin; snapshot times are as recorded in `data/manifest.json` — not real-time data.
