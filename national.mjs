// 전국 출조를 받아 지역(도)별·어종별 출조 인원을 세어 docs/stats.json 으로 저장합니다.
// 요청이 많아서(하루치 약 50여 장) 하루 한 번(한국시간 새벽 5시 실행)만 돌립니다.
// 직접 돌려보려면: node national.mjs
import https from "node:https";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DAYS = 7;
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
        if (res.statusCode !== 200) return fail(new Error(`HTTP ${res.statusCode}`));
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
    catch (e) { if (i >= 3) throw e; await sleep(3000 * i); }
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
    await sleep(1500);
  }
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
const days = {};
for (let i = 0; i < DAYS; i++) {
  const ds = ymd(new Date(n.getTime() + i * 86400e3));
  try {
    days[ds] = await day(ds);
    const tot = Object.values(days[ds].전국).reduce((a, b) => a + b, 0);
    console.log(`  ${ds}: 전국 ${tot}명, 지역 ${Object.keys(days[ds]).length - 1}곳`);
  } catch (e) {
    console.log(`  ${ds} 실패: ${e.message}`);
  }
  await sleep(3000);
}
if (!Object.keys(days).length) { console.log("자료가 없어 저장하지 않습니다."); process.exit(1); }
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ updated: `${ymd(n)} ${p(n.getUTCHours())}:${p(n.getUTCMinutes())}`, days }), "utf8");
console.log("저장 완료");
