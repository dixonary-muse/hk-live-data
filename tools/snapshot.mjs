#!/usr/bin/env node
/* Snapshot mirror data repo (hk-live-data) for hk-live-dashboard.
 *
 * Why: 22 of the 40 sources send no CORS headers, so a browser cannot
 * fetch them directly, and the DATA.GOV.HK Historical Archive route
 * also fails from real browsers (verified 2027-01-01: cloud Chromium
 * x2 + iPhone webview). This script runs server-side in GitHub Actions
 * in this data repo (self-sustaining 15-minute loop,
 * .github/workflows/snapshot.yml), fetches the raw official files
 * (no CORS server-side) and writes them under data/ with
 * data/manifest.json (per-file fetchedAt/status/bytes). The dashboard
 * (dixonary-muse.github.io/hk-live-dashboard/, same origin) fetches
 * hk-live-data/data/<key> and labels the snapshot time — never
 * presented as real-time. Data lives in its own repo so the ~96
 * snapshot commits a day do not bloat the dashboard code repo.
 *
 * Tiering: each file has tierMin (minimum refetch interval). Fast
 * files (AQHI/rain/wind/tide/boundary/cross-ferry/water/occupancy)
 * use tierMin 10 — deliberately below the 15-minute loop cadence,
 * because tierMin == cadence makes the age check (< tier) skip every
 * other run, silently halving freshness to 30 minutes — so they
 * refresh every run; daily files (holidays/property/facilities...)
 * only when their last success is older than the tier, so the repo
 * does not churn megabytes of near-identical commits every 15 min.
 * On failure the previous file is kept and the manifest marks it
 * "stale" (or "error" if there is no previous file) — honest status,
 * never fabricated data.
 *
 * programmes.json is trimmed to upcoming programmes with only the
 * fields the client parser reads (raw SmartPLAY file is ~14 MB), and
 * stats-*.json keep only the latest 24 periods per series (the parser
 * reads the latest two; full_series tables are megabytes);
 * every other file is stored byte-for-byte as published.
 * urbtix.xml is the dated daily batch (today, else previous 2 days);
 * clp.json tries the new CLP URL then the old one.
 *
 * Run locally: node tools/snapshot.mjs [--force]
 */
import { mkdir, readFile, writeFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA_DIR = path.join(ROOT, "data");
const FORCE = process.argv.includes("--force");
const UA = "hk-live-data snapshot (dixonary-muse.github.io/hk-live-data)";

const FILES = [
 {
  "key": "aqhi-cht.xml",
  "url": "https://www.aqhi.gov.hk/epd/ddata/html/out/aqhi_ind_rss_ChT.xml",
  "tierMin": 10
 },
 {
  "key": "aqhi-eng.xml",
  "url": "https://www.aqhi.gov.hk/epd/ddata/html/out/aqhi_ind_rss_Eng.xml",
  "tierMin": 10
 },
 {
  "key": "pollutants-eng.xml",
  "url": "https://www.aqhi.gov.hk/epd/ddata/html/out/24pc_Eng.xml",
  "tierMin": 10
 },
 {
  "key": "pollutants-cht.xml",
  "url": "https://www.aqhi.gov.hk/epd/ddata/html/out/24pc_ChT.xml",
  "tierMin": 10
 },
 {
  "key": "rain-nowcast.csv",
  "url": "https://data.weather.gov.hk/weatherAPI/hko_data/F3/Gridded_rainfall_nowcast.csv",
  "tierMin": 10
 },
 {
  "key": "tide.csv",
  "url": "https://data.weather.gov.hk/weatherAPI/hko_data/tide/ALL_en.csv",
  "tierMin": 10
 },
 {
  "key": "wind-en.csv",
  "url": "https://data.weather.gov.hk/weatherAPI/hko_data/regional-weather/latest_10min_wind.csv",
  "tierMin": 10
 },
 {
  "key": "wind-tc.csv",
  "url": "https://data.weather.gov.hk/weatherAPI/hko_data/regional-weather/latest_10min_wind_uc.csv",
  "tierMin": 10
 },
 {
  "key": "vacancies-tc.json",
  "url": "https://www.csb.gov.hk/datagovhk/gov-vacancies/gov-job-vacancies-tc.json",
  "tierMin": 60
 },
 {
  "key": "vacancies-en.json",
  "url": "https://www.csb.gov.hk/datagovhk/gov-vacancies/gov-job-vacancies-en.json",
  "tierMin": 60
 },
 {
  "key": "boundary-r.json",
  "url": "https://secure1.info.gov.hk/immd/mobileapps/2bb9ae17/data/CPQueueTimeR.json",
  "tierMin": 10
 },
 {
  "key": "boundary-v.json",
  "url": "https://secure1.info.gov.hk/immd/mobileapps/2bb9ae17/data/CPQueueTimeV.json",
  "tierMin": 10
 },
 {
  "key": "street-info.csv",
  "url": "https://resource.data.one.gov.hk/td/psiparkingspaces/spaceinfo/parkingspaces.csv",
  "tierMin": 720
 },
 {
  "key": "street-occupancy.csv",
  "url": "https://resource.data.one.gov.hk/td/psiparkingspaces/occupancystatus/occupancystatus.csv",
  "tierMin": 10
 },
 {
  "key": "sensor-info.json",
  "url": "https://data.nmospiot.gov.hk/api/pvds/Download/parkingspace",
  "tierMin": 720
 },
 {
  "key": "sensor-occupancy.json",
  "url": "https://data.nmospiot.gov.hk/api/pvds/Download/occupancystatus",
  "tierMin": 10
 },
 {
  "key": "food-tc.xml",
  "url": "https://www.cfs.gov.hk/filemanager/foodalert/tc_chi/foodalert_datagovhk.xml",
  "tierMin": 360
 },
 {
  "key": "food-en.xml",
  "url": "https://www.cfs.gov.hk/filemanager/foodalert/english/foodalert_datagovhk.xml",
  "tierMin": 360
 },
 {
  "key": "beach-tc.rss",
  "url": "https://cd.epic.epd.gov.hk/beachpsi/tc/beach2.rss",
  "tierMin": 720
 },
 {
  "key": "beach-en.rss",
  "url": "https://cd.epic.epd.gov.hk/beachpsi/en/beach2.rss",
  "tierMin": 720
 },
 {
  "key": "holidays-en.json",
  "url": "https://www.1823.gov.hk/common/ical/en.json",
  "tierMin": 1440
 },
 {
  "key": "holidays-tc.json",
  "url": "https://www.1823.gov.hk/common/ical/tc.json",
  "tierMin": 1440
 },
 {
  "key": "fuel.json",
  "url": "https://www.consumer.org.hk/pricewatch/oilwatch/opendata/oilprice.json",
  "tierMin": 360
 },
 {
  "key": "pricewatch.json",
  "url": "https://online-price-watch.consumer.org.hk/opw/opendata/pricewatch.json",
  "tierMin": 720
 },
 {
  "key": "culture-events.xml",
  "url": "https://www.lcsd.gov.hk/datagovhk/event/events.xml",
  "tierMin": 720
 },
 {
  "key": "culture-venues.xml",
  "url": "https://www.lcsd.gov.hk/datagovhk/event/venues.xml",
  "tierMin": 720
 },
 {
  "key": "culture-dates.xml",
  "url": "https://www.lcsd.gov.hk/datagovhk/event/eventDates.xml",
  "tierMin": 720
 },
 {
  "key": "press-en.xml",
  "url": "https://www.info.gov.hk/gia/rss/general_en.xml",
  "tierMin": 60
 },
 {
  "key": "press-zh.xml",
  "url": "https://www.info.gov.hk/gia/rss/general_zh.xml",
  "tierMin": 60
 },
 {
  "key": "property-price.csv",
  "url": "https://www.rvd.gov.hk/datagovhk/1.4M.csv",
  "tierMin": 1440
 },
 {
  "key": "property-rent.csv",
  "url": "https://www.rvd.gov.hk/datagovhk/1.3M.csv",
  "tierMin": 1440
 },
 {
  "key": "property-sales.csv",
  "url": "https://www.rvd.gov.hk/datagovhk/7.3.csv",
  "tierMin": 1440
 },
 {
  "key": "vaccination.csv",
  "url": "https://www.chp.gov.hk/files/misc/statistics-gvp.csv",
  "tierMin": 1440
 },
 {
  "key": "resp-flu-2026.csv",
  "url": "https://www.chp.gov.hk/files/misc/detection_of_influenza_viruses_in_respiratory_specimens_in_2026_en.csv",
  "tierMin": 1440
 },
 {
  "key": "resp-other-2026.csv",
  "url": "https://www.chp.gov.hk/files/misc/detection_of_other_respiratory_viruses_in_respiratory_specimens_in_2026_en.csv",
  "tierMin": 1440
 },
 {
  "key": "resp-flu-2027.csv",
  "url": "https://www.chp.gov.hk/files/misc/detection_of_influenza_viruses_in_respiratory_specimens_in_2027_en.csv",
  "tierMin": 1440
 },
 {
  "key": "resp-other-2027.csv",
  "url": "https://www.chp.gov.hk/files/misc/detection_of_other_respiratory_viruses_in_respiratory_specimens_in_2027_en.csv",
  "tierMin": 1440
 },
 {
  "key": "water.csv",
  "url": "https://www.esd.wsd.gov.hk/wsms_open_data/WSMS_OPEN_DATA(all).csv",
  "tierMin": 10
 },
 {
  "key": "crossferry-arrival-en.csv",
  "url": "https://www.mardep.gov.hk/e_files/en/opendata/arrival_en.csv",
  "tierMin": 10
 },
 {
  "key": "crossferry-arrival-tc.csv",
  "url": "https://www.mardep.gov.hk/e_files/hk/opendata/arrival_tc.csv",
  "tierMin": 10
 },
 {
  "key": "crossferry-depart-en.csv",
  "url": "https://www.mardep.gov.hk/e_files/en/opendata/depart_en.csv",
  "tierMin": 10
 },
 {
  "key": "crossferry-depart-tc.csv",
  "url": "https://www.mardep.gov.hk/e_files/hk/opendata/depart_tc.csv",
  "tierMin": 10
 },
 {
  "key": "stats-cpi.json",
  "url": "https://www.censtatd.gov.hk/api/get.php?id=510-60001&lang=en&full_series=1",
  "tierMin": 1440
 },
 {
  "key": "stats-underlying.json",
  "url": "https://www.censtatd.gov.hk/api/get.php?id=510-60002&lang=en&full_series=1",
  "tierMin": 1440
 },
 {
  "key": "stats-labour.json",
  "url": "https://www.censtatd.gov.hk/api/get.php?id=210-06101&lang=en&full_series=1",
  "tierMin": 1440
 },
 {
  "key": "stats-population.json",
  "url": "https://www.censtatd.gov.hk/api/get.php?id=110-01001&lang=en&full_series=1",
  "tierMin": 1440
 },
 {
  "key": "programmes.json",
  "url": "https://data.smartplay.lcsd.gov.hk/rest/cms/api/v1/publ/contents/open-data/activity-prog/file",
  "tierMin": 720
 },
 {
  "key": "fehd-toilets-en.xml",
  "url": "https://www.fehd.gov.hk/english/map/fehd_map_e.xml",
  "tierMin": 1440
 },
 {
  "key": "fehd-toilets-tc.xml",
  "url": "https://www.fehd.gov.hk/tc_chi/map/fehd_map_c.xml",
  "tierMin": 1440
 },
 {
  "key": "restaurants-en.xml",
  "url": "https://www.fehd.gov.hk/english/licensing/license/text/LP_Restaurants_EN.XML",
  "tierMin": 1440
 },
 {
  "key": "restaurants-tc.xml",
  "url": "https://www.fehd.gov.hk/tc_chi/licensing/license/text/LP_Restaurants_TC.XML",
  "tierMin": 1440
 },
 {
  "key": "pharmacy.xml",
  "url": "https://www.drugoffice.gov.hk/eps/psi/LicPharmacyList.xml",
  "tierMin": 1440
 }
];

const PROGRAMME_FIELDS = [
  "ACTIVITY_NO","TC_PGM_NAME","EN_PGM_NAME","TC_ACT_TYPE_NAME","EN_ACT_TYPE_NAME",
  "TC_DISTRICT","EN_DISTRICT","TC_VENUE","EN_VENUE","TC_DAY","EN_DAY",
  "TC_TARGET_GRP","EN_TARGET_GRP","PGM_START_DATE","PGM_END_DATE",
  "PGM_START_TIME","PGM_END_TIME","FEE","QUOTA","PLACES_LEFT","ENROL_METHOD",
  "ENROL_START_DATE","ENROL_END_DATE","BALLOT_START_DATE","BALLOT_END_DATE",
  "OPEN_ENROL_START_DATE","OPEN_ENROL_END_DATE","TC_URL","EN_URL",
];

function hkYmd(offsetDays = 0) {
  const d = new Date(Date.now() + 8 * 3600e3 + offsetDays * 86400e3);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`;
}

async function fetchRaw(url, timeoutMs = 45_000) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": UA, Accept: "*/*" },
        signal: AbortSignal.timeout(timeoutMs),
        redirect: "follow",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length === 0) throw new Error("empty response");
      return buf;
    } catch (e) {
      lastError = e;
      if (attempt < 2) await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function fetchEntry(entry) {
  if (entry.key === "urbtix.xml") {
    let lastError;
    for (const offset of [0, -1, -2]) {
      const ymd = hkYmd(offset);
      try {
        const buf = await fetchRaw(
          `https://fs-open-1304240968.cos.ap-hongkong.myqcloud.com/prod/gprd/URBTIX_eventBatch_${ymd}.xml`,
        );
        if (!buf.includes("<EVENT>")) throw new Error("no EVENT in batch");
        return { buf, note: `batch ${ymd}` };
      } catch (e) { lastError = e; }
    }
    throw lastError;
  }
  if (entry.key === "clp.json") {
    let lastError;
    for (const url of [
      "https://api.clp.com.hk/transDist/mgmtEVChargeInfra/v1/getEVChargerList",
      "https://api.clp.com.hk/evcharger/list",
    ]) {
      try {
        const buf = await fetchRaw(url);
        const json = JSON.parse(buf.toString("utf8"));
        if (!json?.data?.geoLocationResult?.length) throw new Error("no stations");
        return { buf, note: url };
      } catch (e) { lastError = e; }
    }
    throw lastError;
  }
  const buf = await fetchRaw(entry.url, entry.key === "programmes.json" ? 90_000 : 45_000);
  if (entry.key === "programmes.json") {
    const rows = JSON.parse(buf.toString("utf8"));
    if (!Array.isArray(rows) || rows.length === 0) throw new Error("empty programme list");
    const today = hkYmd();
    const todayIso = `${today.slice(0, 4)}-${today.slice(4, 6)}-${today.slice(6, 8)}`;
    const trimmed = rows
      .filter((r) => String(r.PGM_END_DATE ?? "") >= todayIso)
      .map((r) => Object.fromEntries(PROGRAMME_FIELDS.map((f) => [f, r[f] ?? null])));
    return {
      buf: Buffer.from(JSON.stringify(trimmed)),
      note: `trimmed ${rows.length} -> ${trimmed.length} upcoming rows, parser fields only`,
    };
  }
  if (entry.key.startsWith("stats-")) {
    const json = JSON.parse(buf.toString("utf8"));
    const rows = Array.isArray(json.dataSet) ? json.dataSet : [];
    const groups = new Map();
    for (const r of rows) {
      const g = [r.sv, r.svDesc, r.freq, r.SEX ?? "", r.AGE ?? ""].join("|");
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(r);
    }
    const kept = [];
    for (const g of groups.values()) {
      g.sort((a, b) => String(a.period).localeCompare(String(b.period)));
      kept.push(...g.slice(-24));
    }
    return {
      buf: Buffer.from(JSON.stringify({ ...json, dataSet: kept })),
      note: `trimmed ${rows.length} -> ${kept.length} rows (latest 24 periods/series)`,
    };
  }
  return { buf };
}

const ALL = [
  ...FILES,
  { key: "urbtix.xml", url: "https://fs-open-1304240968.cos.ap-hongkong.myqcloud.com/prod/gprd/URBTIX_eventBatch_<YYYYMMDD>.xml", tierMin: 720 },
  { key: "clp.json", url: "https://api.clp.com.hk/transDist/mgmtEVChargeInfra/v1/getEVChargerList", tierMin: 10 },
];

async function main() {
  await mkdir(DATA_DIR, { recursive: true });
  let old = { files: {} };
  try {
    old = JSON.parse(await readFile(path.join(DATA_DIR, "manifest.json"), "utf8"));
  } catch { /* first run */ }
  const now = new Date();
  const manifest = { generatedAt: now.toISOString(), files: {} };
  const queue = [...ALL];
  async function worker() {
    for (;;) {
      const entry = queue.shift();
      if (!entry) return;
      const prev = old.files?.[entry.key];
      const ageMin = prev?.fetchedAt
        ? (now.getTime() - Date.parse(prev.fetchedAt)) / 60_000
        : Infinity;
      if (!FORCE && prev?.status !== "error" && ageMin < entry.tierMin) {
        manifest.files[entry.key] = prev;
        console.log(`skip ${entry.key} (age ${Math.round(ageMin)}m < tier ${entry.tierMin}m)`);
        continue;
      }
      try {
        const { buf, note } = await fetchEntry(entry);
        await writeFile(path.join(DATA_DIR, entry.key), buf);
        manifest.files[entry.key] = {
          url: entry.url, fetchedAt: now.toISOString(), bytes: buf.length,
          status: "ok", ...(note ? { note } : {}),
        };
        console.log(`ok   ${entry.key} ${buf.length} bytes${note ? ` (${note})` : ""}`);
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        let hasOld = false;
        try { hasOld = (await stat(path.join(DATA_DIR, entry.key))).size > 0; } catch {}
        manifest.files[entry.key] = {
          url: entry.url,
          fetchedAt: hasOld ? (prev?.fetchedAt ?? null) : null,
          bytes: hasOld ? (prev?.bytes ?? null) : null,
          status: hasOld ? "stale" : "error",
          lastAttempt: now.toISOString(), error: message,
        };
        console.log(`FAIL ${entry.key}: ${message} (${hasOld ? "keeping previous file" : "no previous file"})`);
      }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  // Stable key order for clean diffs.
  manifest.files = Object.fromEntries(
    Object.entries(manifest.files).sort(([a], [b]) => a.localeCompare(b)),
  );
  await writeFile(
    path.join(DATA_DIR, "manifest.json"),
    JSON.stringify(manifest, null, 1) + "\n",
  );
  const counts = {};
  for (const f of Object.values(manifest.files)) counts[f.status] = (counts[f.status] ?? 0) + 1;
  console.log("manifest:", JSON.stringify(counts));
}

await main();
