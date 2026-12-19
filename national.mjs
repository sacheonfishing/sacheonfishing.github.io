// 전국 출조를 하루 한 번 받아 지역(도)별·어종별 출조 인원 합계만 docs/stats.json 에 날짜별로 쌓습니다.
// 오늘 하루치만(약 55장), 한 장에 20초 쉬어서 20분쯤 걸립니다. 막히면 바로 멈추고 그날은 건너뜁니다.
// 사천 현황판(scrape.mjs)과는 따로 돌아서 이게 실패해도 현황판에는 영향이 없습니다.
import https from "node:https";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const GAP = 20000;      // 요청 사이 쉬는 시간
const KEEP_DAYS = 180;  // 기록 보관 기간
const API = "https://api.sunsang24.com/ship/list";
const OUT = join(dirname(fileURLToPath(import.meta.url)), "docs", "stats.json");
const sleep = ms => new Promise(r => setTimeout(r, ms));

function getJSON(url) {
  return new Promise((ok, fail) => {
    const req = https.get(url, {
      headers: { "User-Agent": "Mozilla/5.0 (sacheon-fishing board)", "Accept": "application/json", "Referer": "https://www.sunsang24.com/" },
      timeout: 30000,
    }, res => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", c => (body += c));
      res.on("end", () => {
        if (res.statusCode !== 200) return fail(Object.assign(new Error(`HTTP ${res.statusCode}`), { blocked: res.statusCode >= 400 && res.statusCode < 500 }));
        try { ok(JSON.parse(body)); } catch { fail(new Error("JSON 아님")); }
      });
    });
    req.on("timeout", () => req.destroy(new Error("시간 초과")));
    req.on("error", fail);
  });
}

async function getPage(ds, page) {
  const q = new URLSearchParams({ type: "general", page, sdate: `${ds},${ds}` });
  for (let i = 1; ; i++) {
    try { return await getJSON(`${API}?${q}`); }
    catch (e) { if (e.blocked || i >= 2) throw e; await sleep(60000); }   // 막힌 거면 다시 두드리지 않음
  }
}

// 출조 인원 = 정원 - 남은 자리 (출항취소·점검일·일정 없는 배는 0)
function people(x) {
  if (!x.schedule_no || !x.fish_type) return 0;
  if (x.schedule_status_code !== "ING" && x.schedule_status_code !== "END") return 0;
  return Math.max(0, (Number(x.embarkation_num) || 0) - (Number(x.remain_embarkation_num) || 0));
}

async function day(ds) {
  const seen = new Map();
  let total = null, got = 0;
  for (let page = 1; page <= 120; page++) {
    const d = await getPage(ds, page);
    total ??= d.total;
    const list = d.list || [];
    if (!list.length) break;
    got += list.length;
    for (const x of list) if (x.schedule_no) seen.set(x.schedule_no, x);
    if (got >= total) break;
    await sleep(GAP);
  }
  if (!total || got < total * 0.95) throw new Error(`다 못 받음 (${got}/${total})`);
  // 지역(도)별 → 어종별 인원. 여러 어종을 잡는 배는 첫 번째 어종으로 셈
  const out = { 전국: {} };
  for (const x of seen.values()) {
    const n = people(x);
    if (!n) continue;
    const fish = String(x.fish_type).split(",")[0].trim();
    const region = x.ship?.area_main || "기타";
    for (const k of ["전국", region]) {
      out[k] ??= {};
      out[k][fish] = (out[k][fish] || 0) + n;
    }
  }
  return out;
}

const n = new Date(Date.now() + 9 * 3600e3);
const p = v => String(v).padStart(2, "0");
const ymd = d => `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
const today = ymd(n);
const stats = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {};
stats.days ??= {};
try {
  stats.days[today] = await day(today);
} catch (e) {
  console.log(`${today} 실패, 오늘은 건너뜀: ${e.message}`);
  process.exit(1);
}
const keep = ymd(new Date(n.getTime() - KEEP_DAYS * 86400e3));
for (const k of Object.keys(stats.days)) if (k < keep) delete stats.days[k];
stats.updated = `${today} ${p(n.getUTCHours())}:${p(n.getUTCMinutes())}`;
writeFileSync(OUT, JSON.stringify(stats), "utf8");
const d = stats.days[today];
console.log(`${today}: 전국 ${Object.values(d.전국).reduce((a, b) => a + b, 0)}명, 지역 ${Object.keys(d).length - 1}곳, 기록 ${Object.keys(stats.days).length}일`);
